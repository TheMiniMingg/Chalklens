# Shared by the Mac builds. Only install a fully signed, verified bundle.
# Failure during compilation or signing leaves the last working app in place.
stage_bundle() {
    stage=$(mktemp -d build/.bundle.XXXXXX)
    next="$stage/${app##*/}"
    trap 'rm -rf "$next"; rmdir "$stage" 2>/dev/null || true' EXIT
    mkdir -p "$next/Contents/MacOS" "$next/Contents/Resources"
}

install_bundle() {
    codesign --force --sign "$identity" "$next"
    codesign --verify --strict "$next"
    if [[ -e "$app" ]]; then mv "$app" "$stage/previous"; fi
    if ! mv "$next" "$app"; then
        if [[ -e "$stage/previous" ]]; then mv "$stage/previous" "$app"; fi
        exit 1
    fi
    rm -rf "$stage/previous"
    echo "$fingerprint $(shasum -a 256 "$binary")" > "$stamp"
    echo "Built $app"
}

unchanged_bundle() {
    [[ -f "$stamp" && -x "$binary" ]] &&
        [[ "$(cat "$stamp")" == "$fingerprint $(shasum -a 256 "$binary")" ]] &&
        codesign --verify --strict "$app" 2>/dev/null
}
