# Open questions

- Password hash import: the directory verifies only its own scrypt hashes and every account path (CLI, admin API,
  `[bootstrap] accounts`) takes a plaintext password, so accounts moved from Dovecot (`{SHA512-CRYPT}`, `{BLF-CRYPT}`,
  `{ARGON2ID}`, `{SSHA512}`) or other crypt(3)/bcrypt/argon2 stores need new passwords. Accept these hashes on
  import and rehash to scrypt at the first login?
