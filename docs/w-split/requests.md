# w-split: CHANGELOG lines

- fix(mailauth): skip SPF for private client IPs
- refactor(sasl): split @haraka/sasl from auth
- refactor(queue): own the local delivery seam
- feat(suite): add haraka-suite; haraka is the MTA
- feat(cli): haraka bin hands over to haraka-suite
- test: check haraka reaches no suite package
- fix(outbound): sign DSNs from keys_dir; no warning
