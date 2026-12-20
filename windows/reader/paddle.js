'use strict';
// PaddleOCR text reader for Chalk Lens on Windows.
//
// A line-by-line port of RapidOCR 1.4.4 (rapidocr_onnxruntime), the reader
// that passed the Windows reading test on the 2,047 recorded frames
// (windows-lens/reading-test/REPORT.md): PP-OCRv4 mobile detection,
// PP-OCRv5 Latin mobile recognition, no angle classifier, frame zoomed 2x.
// Every step keeps RapidOCR's order, sizes, thresholds and number types
// (float32 where NumPy works in float32, round-half-even where NumPy
// rounds), so the same frame gives the same text boxes. The images are
// handled with OpenCV (opencv.js, the same library RapidOCR calls) and the
// box growth with Clipper (the library pyclipper wraps).
//
// Output: Lens's own box format, as Reader.swift returns it from Vision:
// [{t, x, y, w, h, s}] with x, y, w, h as fractions of the frame, y from the top.

const fs = require('fs');
const ClipperLib = require('clipper-lib');

const f32 = Math.fround;

// NumPy and Python round halves to even.
function roundHalfEven(x) {
  const r = Math.round(x);
  if (Math.abs(x % 1) === 0.5 && r % 2 !== 0) return r - 1;
  return r;
}
// Python's round(x / 32) * 32 on the int() of a size.
const to32 = (n) => roundHalfEven(n / 32) * 32;

let cvPromise = null;
function loadCV() {
  if (!cvPromise) {
    cvPromise = (async () => {
      const m = require('@techstark/opencv-js');
      if (typeof m.then === 'function') return await m;
      if (!m.Mat) await new Promise((resolve) => { m.onRuntimeInitialized = resolve; });
      return m;
    })();
  }
  return cvPromise;
}

const DEFAULTS = {
  // Global
  textScore: 0.5,
  minHeight: 30,
  widthHeightRatio: 8,
  maxSideLen: 2000,
  minSideLen: 30,
  // Det
  limitSideLen: 736,
  limitType: 'min',
  thresh: 0.3,
  boxThresh: 0.5,
  maxCandidates: 1000,
  unclipRatio: 1.6,
  useDilation: true,
  // Rec
  recShape: [3, 48, 320],
  recBatch: 6,
  // Lens: the frame is zoomed 2x first (reading test, "Latin 2x").
  scale: 2,
  threads: 1,
};

class PaddleReader {
  static async create(options) {
    const o = { ...DEFAULTS, ...options };
    const ort = o.ort || require('onnxruntime-node');
    const cv = await loadCV();
    const session = {
      intraOpNumThreads: o.threads,
      interOpNumThreads: 1,
      graphOptimizationLevel: 'all',
      executionMode: 'sequential',
    };
    const det = await ort.InferenceSession.create(o.detModel, session);
    const rec = await ort.InferenceSession.create(o.recModel, session);
    const lines = fs.readFileSync(o.recDict, 'utf8').split('\n');
    // Python's readlines() keeps no empty last line after a final newline.
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    const chars = lines.map((l) => l.replace(/\r$/, ''));
    chars.push(' ');
    chars.unshift('blank');
    return new PaddleReader(o, ort, cv, det, rec, chars);
  }

  constructor(o, ort, cv, det, rec, chars) {
    this.o = o; this.ort = ort; this.cv = cv; this.det = det; this.rec = rec; this.chars = chars;
  }

  // image: {width, height, data, format}: format 'rgba' (canvas ImageData),
  // 'bgra' (Windows capture buffers) or 'bgr' (OpenCV, tests).
  // scale: the zoom before reading (RapidOCR's own size limits then apply);
  // maxSideLen: RapidOCR's long-side cap (2000), raised for a larger zoom.
  // Returns Lens boxes, top-left origin, fractions of the image.
  async read(image, { scale = this.o.scale, maxSideLen = this.o.maxSideLen } = {}) {
    const cv = this.cv;
    const { width: W, height: H } = image;
    const format = image.format || 'rgba';
    let src;
    if (format === 'bgr') {
      src = new cv.Mat(H, W, cv.CV_8UC3);
      src.data.set(image.data.subarray(0, W * H * 3));
    } else {
      const rgba = new cv.Mat(H, W, cv.CV_8UC4);
      rgba.data.set(image.data.subarray(0, W * H * 4));
      src = new cv.Mat();
      // Canvas and Electron bitmaps are RGBA or BGRA; RapidOCR works on BGR.
      cv.cvtColor(rgba, src, format === 'bgra' ? cv.COLOR_BGRA2BGR : cv.COLOR_RGBA2BGR);
      rgba.delete();
    }
    let zoomed = src;
    if (scale !== 1) {
      zoomed = new cv.Mat();
      cv.resize(src, zoomed, new cv.Size(0, 0), scale, scale, cv.INTER_CUBIC);
      src.delete();
    }
    try {
      const res = await this.ocr(zoomed, maxSideLen);
      const boxes = [];
      for (const [pts, text, score] of res) {
        const xs = pts.map((p) => p[0] / scale), ys = pts.map((p) => p[1] / scale);
        const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
        const x = x0 / W, y = y0 / H;
        let w = (x1 - x0) / W, h = (y1 - y0) / H;
        // A box on the right or bottom edge can sum past 1 by one rounding
        // step; Lens's rules then ignore it, as they would a box off screen.
        if (x + w > 1) w = 1 - x;
        if (y + h > 1) h = 1 - y;
        boxes.push({ t: text, x, y, w, h, s: score });
      }
      return boxes;
    } finally {
      zoomed.delete();
    }
  }

  // RapidOCR.__call__ with use_cls=False. img: BGR Mat (not freed here).
  // Free both models' sessions (the worker does this before it ends).
  async release() {
    await Promise.all([this.det.release(), this.rec.release()]);
  }

  async ocr(input, maxSideLen = this.o.maxSideLen) {
    const cv = this.cv, o = this.o;
    const rawH = input.rows, rawW = input.cols;
    let img = input, owned = false;
    let ratioH = 1, ratioW = 1;
    // preprocess: reduce_max_side, then increase_min_side
    if (Math.max(rawH, rawW) > maxSideLen) {
      const r = this.sideResize(img, maxSideLen, 'max');
      img = r.img; owned = true; ratioH = r.ratioH; ratioW = r.ratioW;
    }
    if (Math.min(img.rows, img.cols) < o.minSideLen) {
      const r = this.sideResize(img, o.minSideLen, 'min');
      if (owned) img.delete();
      img = r.img; owned = true; ratioH = r.ratioH; ratioW = r.ratioW;
    }
    // maybe_add_letterbox
    let padTop = 0;
    {
      const h = img.rows, w = img.cols;
      const useLimitRatio = o.widthHeightRatio === -1 ? false : w / h > o.widthHeightRatio;
      if (h <= o.minHeight || useLimitRatio) {
        const newH = Math.max(Math.trunc(w / o.widthHeightRatio), o.minHeight) * 2;
        padTop = Math.trunc(Math.abs(newH - h) / 2);
        const padded = new cv.Mat();
        cv.copyMakeBorder(img, padded, padTop, padTop, 0, 0, cv.BORDER_CONSTANT, new cv.Scalar(0, 0, 0, 0));
        if (owned) img.delete();
        img = padded; owned = true;
      }
    }
    try {
      let boxes = await this.detect(img);
      if (!boxes || boxes.length < 1) return [];
      boxes = sortedBoxes(boxes);
      const crops = boxes.map((b) => this.rotateCrop(img, b));
      let rec;
      try {
        rec = await this.recognize(crops);
      } finally {
        for (const c of crops) c.delete();
      }
      // _get_origin_points: undo the letterbox, then the side resize, in float32
      // (NumPy casts the Python ratio to float32 before an in-place multiply).
      const rw32 = f32(ratioW), rh32 = f32(ratioH);
      const out = [];
      for (let i = 0; i < boxes.length; i++) {
        const [text, score] = rec[i];
        if (!(score >= o.textScore)) continue;
        const pts = boxes[i].map(([x, y]) => {
          let px = f32(x - 0), py = f32(y - padTop);
          px = f32(px * rw32); py = f32(py * rh32);
          if (px < 0) px = 0; if (py < 0) py = 0;
          if (px > rawW) px = rawW; if (py > rawH) py = rawH;
          return [px, py];
        });
        out.push([pts, text, score]);
      }
      return out;
    } finally {
      if (owned) img.delete();
    }
  }

  // reduce_max_side / increase_min_side (Global, default INTER_LINEAR resize).
  sideResize(img, limit, kind) {
    const cv = this.cv;
    const h = img.rows, w = img.cols;
    let ratio = 1.0;
    if (kind === 'max' ? Math.max(h, w) > limit : Math.min(h, w) < limit) {
      if (kind === 'max') ratio = h > w ? limit / h : limit / w;
      else ratio = h < w ? limit / h : limit / w;
    }
    const resizeH = to32(Math.trunc(h * ratio)), resizeW = to32(Math.trunc(w * ratio));
    if (resizeW <= 0 || resizeH <= 0) throw new Error('resize_w or resize_h is less than or equal to 0');
    const out = new cv.Mat();
    cv.resize(img, out, new cv.Size(resizeW, resizeH), 0, 0, cv.INTER_LINEAR);
    return { img: out, ratioH: h / resizeH, ratioW: w / resizeW };
  }

  // TextDetector.__call__: boxes as [[x,y]x4] (tl, tr, br, bl), float32 values that are whole numbers.
  async detect(img) {
    const cv = this.cv, o = this.o;
    const h = img.rows, w = img.cols;
    // DetPreProcess with limit_type 'min' (RapidOCR's config).
    let ratio;
    if (o.limitType === 'max') {
      ratio = Math.max(h, w) > o.limitSideLen ? (h > w ? o.limitSideLen / h : o.limitSideLen / w) : 1.0;
    } else {
      ratio = Math.min(h, w) < o.limitSideLen ? (h < w ? o.limitSideLen / h : o.limitSideLen / w) : 1.0;
    }
    const rh = to32(Math.trunc(h * ratio)), rw = to32(Math.trunc(w * ratio));
    if (rw <= 0 || rh <= 0) return null;
    const resized = new cv.Mat();
    cv.resize(img, resized, new cv.Size(rw, rh), 0, 0, cv.INTER_LINEAR);
    const px = resized.data;
    const plane = rh * rw;
    const input = new Float32Array(3 * plane);
    const k = f32(1 / 255);
    // (img.astype(float32) * (1/255) - mean) / std: the product in float32,
    // the rest in float64, then float32.
    const lut = new Float32Array(256);
    for (let v = 0; v < 256; v++) lut[v] = f32((f32(v * k) - 0.5) / 0.5);
    for (let i = 0; i < plane; i++) {
      input[i] = lut[px[3 * i]];
      input[plane + i] = lut[px[3 * i + 1]];
      input[2 * plane + i] = lut[px[3 * i + 2]];
    }
    resized.delete();
    const feeds = { [this.det.inputNames[0]]: new this.ort.Tensor('float32', input, [1, 3, rh, rw]) };
    const result = await this.det.run(feeds);
    const pred = result[this.det.outputNames[0]];
    const [, , ph, pw] = pred.dims;
    const boxes = this.dbPostProcess(pred.data, ph, pw, w, h);
    // filter_tag_det_res
    const outBoxes = [];
    for (const raw of boxes) {
      const box = orderPointsClockwise(raw);
      for (const p of box) {
        p[0] = Math.trunc(Math.min(Math.max(p[0], 0), w - 1));
        p[1] = Math.trunc(Math.min(Math.max(p[1], 0), h - 1));
      }
      const rectW = Math.trunc(norm32(box[0], box[1]));
      const rectH = Math.trunc(norm32(box[0], box[3]));
      if (rectW <= 3 || rectH <= 3) continue;
      outBoxes.push(box);
    }
    return outBoxes;
  }

  // DBPostProcess (thresh 0.3, box_thresh 0.5, unclip 1.6, dilation 2x2, fast score).
  dbPostProcess(pred, height, width, destW, destH) {
    const cv = this.cv, o = this.o;
    const n = height * width;
    const seg = new cv.Mat(height, width, cv.CV_8UC1);
    const sd = seg.data;
    for (let i = 0; i < n; i++) sd[i] = pred[i] > o.thresh ? 1 : 0;
    let mask = seg;
    if (o.useDilation) {
      mask = new cv.Mat();
      const kernel = cv.Mat.ones(2, 2, cv.CV_8U);
      cv.dilate(seg, mask, kernel, new cv.Point(-1, -1), 1, cv.BORDER_CONSTANT, cv.morphologyDefaultBorderValue());
      kernel.delete();
      seg.delete();
    }
    // (bitmap * 255).astype(uint8)
    const md = mask.data;
    for (let i = 0; i < n; i++) md[i] = md[i] ? 255 : 0;
    const predMat = cv.matFromArray(height, width, cv.CV_32F, pred);
    const contours = new cv.MatVector();
    const hierarchy = new cv.Mat();
    cv.findContours(mask, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
    mask.delete(); hierarchy.delete();
    const boxes = [];
    const count = Math.min(contours.size(), o.maxCandidates);
    try {
      for (let index = 0; index < count; index++) {
        const contour = contours.get(index);
        const { box: points, sside } = getMiniBoxes(cv, contour);
        contour.delete();
        if (sside < 3) continue;
        const score = boxScoreFast(cv, predMat, points);
        if (o.boxThresh > score) continue;
        const expanded = unclip(points, o.unclipRatio);
        if (!expanded) continue;
        const exMat = cv.matFromArray(expanded.length, 1, cv.CV_32SC2, expanded.flat());
        const { box, sside: s2 } = getMiniBoxes(cv, exMat);
        exMat.delete();
        if (s2 < 3 + 2) continue;
        // np.clip(np.round(box / width * dest_width), 0, dest_width), float32 math, int32 result
        const out = box.map(([x, y]) => [
          Math.min(Math.max(roundHalfEven(f32(f32(x / width) * destW)), 0), destW),
          Math.min(Math.max(roundHalfEven(f32(f32(y / height) * destH)), 0), destH),
        ]);
        boxes.push(out);
      }
    } finally {
      contours.delete(); predMat.delete();
    }
    return boxes;
  }

  // get_rotate_crop_image: a BGR Mat for one box.
  rotateCrop(img, points) {
    const cv = this.cv;
    const cropW = Math.trunc(Math.max(norm32(points[0], points[1]), norm32(points[2], points[3])));
    const cropH = Math.trunc(Math.max(norm32(points[0], points[3]), norm32(points[1], points[2])));
    const srcPts = cv.matFromArray(4, 1, cv.CV_32FC2, points.flat());
    const dstPts = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, cropW, 0, cropW, cropH, 0, cropH]);
    const M = cv.getPerspectiveTransform(srcPts, dstPts);
    const dst = new cv.Mat();
    cv.warpPerspective(img, dst, M, new cv.Size(cropW, cropH), cv.INTER_CUBIC, cv.BORDER_REPLICATE, new cv.Scalar());
    srcPts.delete(); dstPts.delete(); M.delete();
    if (dst.rows * 1.0 / dst.cols >= 1.5) {
      const rot = new cv.Mat();
      // np.rot90: 90 degrees counterclockwise.
      cv.rotate(dst, rot, cv.ROTATE_90_COUNTERCLOCKWISE);
      dst.delete();
      return rot;
    }
    return dst;
  }

  // TextRecognizer.__call__: [[text, score]] in the crops' order.
  async recognize(crops) {
    const o = this.o;
    const [imgC, imgH, imgW0] = o.recShape;
    const widthList = crops.map((c) => c.cols / c.rows);
    const indices = argsort(widthList);
    const res = new Array(crops.length).fill(null).map(() => ['', 0.0]);
    for (let beg = 0; beg < crops.length; beg += o.recBatch) {
      const end = Math.min(crops.length, beg + o.recBatch);
      let maxWh = imgW0 / imgH;
      for (let i = beg; i < end; i++) {
        const c = crops[indices[i]];
        maxWh = Math.max(maxWh, (c.cols * 1.0) / c.rows);
      }
      const imgW = Math.trunc(imgH * maxWh);
      const batch = new Float32Array((end - beg) * imgC * imgH * imgW);
      for (let i = beg; i < end; i++) {
        this.resizeNormImg(crops[indices[i]], imgH, imgW, batch, (i - beg) * imgC * imgH * imgW);
      }
      const feeds = { [this.rec.inputNames[0]]: new this.ort.Tensor('float32', batch, [end - beg, imgC, imgH, imgW]) };
      const result = await this.rec.run(feeds);
      const preds = result[this.rec.outputNames[0]];
      const decoded = this.ctcDecode(preds.data, preds.dims);
      for (let r = 0; r < decoded.length; r++) res[indices[beg + r]] = decoded[r];
    }
    return res;
  }

  resizeNormImg(img, imgH, imgW, out, offset) {
    const cv = this.cv;
    const h = img.rows, w = img.cols;
    const ratio = w / h;
    const resizedW = Math.ceil(imgH * ratio) > imgW ? imgW : Math.trunc(Math.ceil(imgH * ratio));
    const resized = new cv.Mat();
    cv.resize(img, resized, new cv.Size(resizedW, imgH), 0, 0, cv.INTER_LINEAR);
    const d = resized.data;
    const plane = imgH * imgW;
    for (let y = 0; y < imgH; y++) {
      for (let x = 0; x < resizedW; x++) {
        const p = 3 * (y * resizedW + x);
        for (let c = 0; c < 3; c++) {
          // float32: v / 255, then -= 0.5, then /= 0.5
          out[offset + c * plane + y * imgW + x] = f32(f32(f32(d[p + c] / 255) - 0.5) / 0.5);
        }
      }
    }
    resized.delete();
  }

  // CTCLabelDecode with duplicate removal; the score is the mean probability
  // of the kept steps (float64 mean of float32 values).
  ctcDecode(data, dims) {
    const [N, T, C] = dims;
    const out = [];
    for (let b = 0; b < N; b++) {
      let prev = -1, text = '', sum = 0, kept = 0;
      for (let t = 0; t < T; t++) {
        const base = (b * T + t) * C;
        let best = 0, bestP = data[base];
        for (let c = 1; c < C; c++) {
          const v = data[base + c];
          if (v > bestP) { bestP = v; best = c; }
        }
        const dup = t > 0 && best === prev;
        prev = best;
        if (dup || best === 0) continue;
        text += this.chars[best];
        sum += bestP; kept++;
      }
      out.push([text, kept ? sum / kept : 0]);
    }
    return out;
  }
}

// ||a - b|| in float32 (np.linalg.norm of a float32 vector).
function norm32(a, b) {
  const dx = f32(a[0] - b[0]), dy = f32(a[1] - b[1]);
  return f32(Math.sqrt(f32(f32(dx * dx) + f32(dy * dy))));
}

// get_mini_boxes: minAreaRect, boxPoints, sorted by x, then tl, tr, br, bl.
function getMiniBoxes(cv, contour) {
  const rect = cv.minAreaRect(contour);
  const pts = boxPoints(rect);
  // Python's sorted() is stable.
  const points = pts.map((p, i) => [p, i]).sort((a, b) => (a[0][0] - b[0][0]) || (a[1] - b[1])).map((x) => x[0]);
  let i1, i2, i3, i4;
  if (points[1][1] > points[0][1]) { i1 = 0; i4 = 1; } else { i1 = 1; i4 = 0; }
  if (points[3][1] > points[2][1]) { i2 = 2; i3 = 3; } else { i2 = 3; i3 = 2; }
  return { box: [points[i1], points[i2], points[i3], points[i4]], sside: Math.min(rect.size.width, rect.size.height) };
}

// cv2.boxPoints (RotatedRect::points), in float32 like OpenCV.
function boxPoints(rect) {
  const angle = rect.angle * Math.PI / 180;
  const b = f32(Math.cos(angle) * 0.5), a = f32(Math.sin(angle) * 0.5);
  const cx = rect.center.x, cy = rect.center.y, w = rect.size.width, h = rect.size.height;
  const p0 = [f32(cx - a * h - b * w), f32(cy + b * h - a * w)];
  const p1 = [f32(cx + a * h - b * w), f32(cy - b * h - a * w)];
  const p2 = [f32(2 * cx - p0[0]), f32(2 * cy - p0[1])];
  const p3 = [f32(2 * cx - p1[0]), f32(2 * cy - p1[1])];
  return [p0, p1, p2, p3];
}

// box_score_fast: mean of the prediction inside the box polygon.
function boxScoreFast(cv, pred, box) {
  const h = pred.rows, w = pred.cols;
  const clip = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
  const xs = box.map((p) => p[0]), ys = box.map((p) => p[1]);
  const xmin = clip(Math.floor(Math.min(...xs)), 0, w - 1);
  const xmax = clip(Math.ceil(Math.max(...xs)), 0, w - 1);
  const ymin = clip(Math.floor(Math.min(...ys)), 0, h - 1);
  const ymax = clip(Math.ceil(Math.max(...ys)), 0, h - 1);
  const mask = cv.Mat.zeros(ymax - ymin + 1, xmax - xmin + 1, cv.CV_8UC1);
  const poly = box.map(([x, y]) => [Math.trunc(f32(x - xmin)), Math.trunc(f32(y - ymin))]).flat();
  const pts = cv.matFromArray(4, 1, cv.CV_32SC2, poly);
  const vec = new cv.MatVector();
  vec.push_back(pts);
  cv.fillPoly(mask, vec, new cv.Scalar(1));
  const roi = pred.roi(new cv.Rect(xmin, ymin, xmax - xmin + 1, ymax - ymin + 1));
  const m = cv.mean(roi, mask)[0];
  roi.delete(); vec.delete(); pts.delete(); mask.delete();
  return m;
}

// unclip: grow the box by area * ratio / perimeter with a round join
// (shapely for area and length, pyclipper for the offset; pyclipper
// truncates the float corners to integers).
function unclip(box, ratio) {
  let area = 0, length = 0;
  for (let i = 0; i < 4; i++) {
    const [x1, y1] = box[i], [x2, y2] = box[(i + 1) % 4];
    area += x1 * y2 - x2 * y1;
    length += Math.hypot(x2 - x1, y2 - y1);
  }
  area = Math.abs(area) / 2;
  const distance = (area * ratio) / length;
  const co = new ClipperLib.ClipperOffset(2.0, 0.25);
  co.AddPath(box.map(([x, y]) => ({ X: Math.trunc(x), Y: Math.trunc(y) })), ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
  const solution = new ClipperLib.Paths();
  co.Execute(solution, distance);
  if (!solution.length) return null;
  const pts = [];
  for (const path of solution) for (const p of path) pts.push([p.X, p.Y]);
  return pts;
}

// order_points_clockwise (imutils): tl, tr, br, bl.
function orderPointsClockwise(pts) {
  const byX = argsort(pts.map((p) => p[0])).map((i) => pts[i]);
  const left = byX.slice(0, 2), right = byX.slice(2);
  const l = argsort(left.map((p) => p[1])).map((i) => left[i]);
  const r = argsort(right.map((p) => p[1])).map((i) => right[i]);
  return [[...l[0]], [...r[0]], [...r[1]], [...l[1]]].map(([x, y]) => [f32(x), f32(y)]);
}

// Stable argsort. NumPy's default sort is stable for the short arrays it
// sorts here; for the text crops it can break ties differently (see README).
function argsort(values) {
  return values.map((v, i) => [v, i]).sort((a, b) => (a[0] - b[0]) || (a[1] - b[1])).map((x) => x[1]);
}

// RapidOCR.sorted_boxes: top to bottom, then left to right within 10 px.
function sortedBoxes(boxes) {
  const b = boxes.map((x, i) => [x, i]).sort((p, q) => (p[0][0][1] - q[0][0][1]) || (p[0][0][0] - q[0][0][0]) || (p[1] - q[1])).map((x) => x[0]);
  for (let i = 0; i < b.length - 1; i++) {
    for (let j = i; j >= 0; j--) {
      if (Math.abs(b[j + 1][0][1] - b[j][0][1]) < 10 && b[j + 1][0][0] < b[j][0][0]) {
        const t = b[j]; b[j] = b[j + 1]; b[j + 1] = t;
      } else break;
    }
  }
  return b;
}

module.exports = { PaddleReader, loadCV, roundHalfEven, _test: { boxPoints, unclip, sortedBoxes, orderPointsClockwise, getMiniBoxes } };
