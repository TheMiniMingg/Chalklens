// Read only the packaged, precomputed NBA entries. No database creation, shell or Python.
import Foundation
import SQLite3
import CryptoKit

enum HistoryStore {
    static func load(_ file: URL, keys: [[Int]]) -> [[String: Any]] {
        guard (1...10).contains(keys.count), keys.allSatisfy({ $0.count == 2 }) else { return [] }
        var db: OpaquePointer?
        defer { sqlite3_close(db) }
        guard sqlite3_open_v2(file.path, &db, SQLITE_OPEN_READONLY, nil) == SQLITE_OK else { return [] }
        var query: OpaquePointer?
        defer { sqlite3_finalize(query) }
        guard sqlite3_prepare_v2(db, "SELECT payload,digest FROM entries WHERE pid=? AND era=?", -1,
                                 &query, nil) == SQLITE_OK else { return [] }
        var seen = Set<[Int]>()
        var result = [[String:Any]]()
        for pair in keys where seen.insert(pair).inserted {
            guard sqlite3_reset(query) == SQLITE_OK,
                  sqlite3_bind_int64(query, 1, Int64(pair[0])) == SQLITE_OK,
                  sqlite3_bind_int64(query, 2, Int64(pair[1])) == SQLITE_OK,
                  sqlite3_step(query) == SQLITE_ROW,
                  let p = sqlite3_column_blob(query, 0),
                  let hash = sqlite3_column_blob(query, 1),
                  sqlite3_column_bytes(query, 1) == 32 else { return [] }
            let body = Data(bytes:p, count:Int(sqlite3_column_bytes(query, 0)))
            guard Data(SHA256.hash(data:body)) == Data(bytes:hash, count:32),
                  let entry = try? JSONSerialization.jsonObject(with:body) as? [String:Any],
                  entry["id"] as? Int == pair[0], entry["era"] as? Int == pair[1],
                  let games = entry["games"] as? [[Any]], !games.isEmpty else { return [] }
            result.append(entry)
        }
        return result
    }
}
