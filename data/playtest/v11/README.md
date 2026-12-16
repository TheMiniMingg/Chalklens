# Historical playtests, v11 review subset

This subset includes 18 historical tables and one source index. The exports contain 53 run rows and 127 round rows. Join by run and round where available. A summary, stage or partial row can describe the same event as another table. Do not pool successive versions.

The broader original snapshot has 921 observation rows, including 538 missing observed scores and 46 missing selection flags. That mixed-source table, raw evidence and provider checks are withheld. Do not impute an unknown result from the total score. Missing modes and timing remain unknown. Payout fields describe game displays, not evidence of financial transactions. Manual claims do not verify runtime identity or when a choice was made. These records are historical and must stay outside frozen holdouts.

The 205 source entries retain logical path, length and SHA-256. Original locations were removed. The paths refer to the historical catalog, including sources outside this subset. Source hashes identify those originals. They are not required for local checksum verification. This is a partial export, not a complete database rebuild.

Run shasum -a 256 -c SHA256SUMS in this directory to check the included files.
