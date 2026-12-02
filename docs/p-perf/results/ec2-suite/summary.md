# Bench suite

- machine: `{"platform":"linux","release":"7.0.0-1018-aws","arch":"x64","nproc":16,"cpu":"Intel(R) Xeon(R) Platinum 8488C","mem_gb":31,"node":"v24.22.1","loadavg":[0.43,0.31,0.14],"at":"2026-12-02T00:19:33.552Z","top":[],"containers":[]}`
- machine: `{"platform":"linux","release":"7.0.0-1018-aws","arch":"x64","nproc":16,"cpu":"Intel(R) Xeon(R) Platinum 8488C","mem_gb":31,"node":"v24.22.1","loadavg":[1.37,1.85,1.77],"at":"2026-12-02T01:01:24.969Z","top":[],"containers":[]}`

| area | scenario | metric | v3 | v4 |
| --- | --- | --- | --- | --- |
| smtp | 2k-lockstep-c50 | msgs_per_s | 3076 (3040–3124, n=5) | 6278 (6116–6391, n=5) |
| smtp | 2k-lockstep-c50 | cpu_ms_per_msg | 0.373 (0.365–0.382, n=5) | 0.200 (0.196–0.207, n=5) |
| smtp | 2k-lockstep-c50 | p99_ms | 30.65 (29.91–30.89, n=5) | 18.07 (17.47–18.40, n=5) |
| smtp | 2k-lockstep-c50 | eld_p99_ms | 5.11 (4.55–5.26, n=5) | 6.88 (5.90–8.53, n=5) |
| smtp | 2k-lockstep-c50 | rss_max_mb | 275 (274–275, n=5) | 468 (468–469, n=5) |
| smtp | 2k-lockstep-c50 | loadavg_1m | 2.28 (0.430–2.90, n=5) | 2.41 (0.480–2.65, n=5) |
| smtp | 2k-pipelined-c50 | msgs_per_s | 1226 (1226–1227, n=5) | 7306 (7111–7365, n=5) |
| smtp | 2k-pipelined-c50 | cpu_ms_per_msg | 0.492 (0.487–0.499, n=5) | 0.177 (0.172–0.180, n=5) |
| smtp | 2k-pipelined-c50 | p99_ms | 44.07 (43.99–44.43, n=5) | 15.48 (15.26–15.77, n=5) |
| smtp | 2k-pipelined-c50 | eld_p99_ms | 1.55 (1.10–1.98, n=5) | 7.94 (7.38–8.43, n=5) |
| smtp | 2k-pipelined-c50 | rss_max_mb | 264 (251–264, n=5) | 473 (472–474, n=5) |
| smtp | 2k-pipelined-c50 | loadavg_1m | 1.78 (0.510–2.04, n=5) | 1.84 (0.400–2.00, n=5) |
| smtp | 2k-1msg-c50 | msgs_per_s | 1228 (1225–1245, n=5) | 1793 (1727–1822, n=5) |
| smtp | 2k-1msg-c50 | cpu_ms_per_msg | 0.938 (0.933–0.948, n=5) | 0.680 (0.668–0.700, n=5) |
| smtp | 2k-1msg-c50 | p99_ms | 8.39 (8.33–8.60, n=5) | 9.26 (9.13–9.32, n=5) |
| smtp | 2k-1msg-c50 | eld_p99_ms | 2.17 (1.30–2.83, n=5) | 4.33 (3.82–5.84, n=5) |
| smtp | 2k-1msg-c50 | rss_max_mb | 266 (265–269, n=5) | 588 (570–600, n=5) |
| smtp | 2k-1msg-c50 | loadavg_1m | 1.42 (0.450–1.74, n=5) | 1.43 (0.540–2.02, n=5) |
| smtp | 100k-c50 | msgs_per_s | 846 (835–852, n=5) | 3243 (3218–3288, n=5) |
| smtp | 100k-c50 | cpu_ms_per_msg | 1.55 (1.51–1.60, n=5) | 0.470 (0.463–0.478, n=5) |
| smtp | 100k-c50 | p99_ms | 109 (108–110, n=5) | 34.55 (33.89–34.90, n=5) |
| smtp | 100k-c50 | eld_p99_ms | 17.92 (16.41–26.70, n=5) | 8.87 (8.14–10.92, n=5) |
| smtp | 100k-c50 | rss_max_mb | 318 (310–323, n=5) | 330 (327–351, n=5) |
| smtp | 100k-c50 | loadavg_1m | 1.42 (0.650–1.79, n=5) | 1.58 (0.650–1.91, n=5) |
| smtp | 5m-c10 | msgs_per_s | 25.81 (25.69–25.93, n=5) | 141 (139–143, n=5) |
| smtp | 5m-c10 | cpu_ms_per_msg | 51.31 (50.78–51.69, n=5) | 14.25 (14.16–14.38, n=5) |
| smtp | 5m-c10 | p99_ms | 607 (591–615, n=5) | 114 (112–116, n=5) |
| smtp | 5m-c10 | eld_p99_ms | 94.66 (86.67–112, n=5) | 16.59 (15.46–20.31, n=5) |
| smtp | 5m-c10 | rss_max_mb | 333 (303–360, n=5) | 266 (248–289, n=5) |
| smtp | 5m-c10 | loadavg_1m | 1.38 (0.710–2.00, n=5) | 1.23 (0.700–1.78, n=5) |
| smtp | starttls-1msg-c50 | msgs_per_s | 632 (621–643, n=5) | 760 (741–767, n=5) |
| smtp | starttls-1msg-c50 | cpu_ms_per_msg | 2.17 (2.12–2.23, n=5) | 1.52 (1.50–1.56, n=5) |
| smtp | starttls-1msg-c50 | p99_ms | 13.39 (12.89–14.36, n=5) | 12.36 (11.87–13.04, n=5) |
| smtp | starttls-1msg-c50 | eld_p99_ms | 2.84 (2.59–3.98, n=5) | 4.06 (3.18–4.70, n=5) |
| smtp | starttls-1msg-c50 | rss_max_mb | 176 (164–194, n=5) | 419 (412–422, n=5) |
| smtp | starttls-1msg-c50 | loadavg_1m | 1.25 (0.980–1.90, n=5) | 1.39 (1.08–2.00, n=5) |
| smtp | idle-5000 | rss_per_conn_kb | 16.25 (16.10–16.74, n=5) | 23.24 (21.89–23.78, n=5) |
| smtp | idle-5000 | loadavg_1m | 1.23 (0.840–1.60, n=5) | 1.13 (0.900–1.55, n=5) |
| smtp | 2k-c50-noop50 | msgs_per_s | 1518 (1510–1567, n=5) | 3414 (3359–3459, n=3) |
| smtp | 2k-c50-noop50 | cpu_ms_per_msg | 0.771 (0.750–0.776, n=5) | 0.349 (0.342–0.354, n=3) |
| smtp | 2k-c50-noop50 | p99_ms | 62.52 (60.51–62.71, n=5) | 28.57 (27.47–28.88, n=3) |
| smtp | 2k-c50-noop50 | eld_p99_ms | 10.20 (8.42–15.18, n=5) | 5.61 (5.22–5.87, n=3) |
| smtp | 2k-c50-noop50 | rss_max_mb | 266 (264–289, n=5) | 475 (474–478, n=3) |
| smtp | 2k-c50-noop50 | loadavg_1m | 1.04 (0.560–1.31, n=5) | 1.14 (0.780–1.24, n=5) |
| smtp | 2k-c50-realistic | msgs_per_s | 862 (846–869, n=5) | 1125 (1118–1139, n=5) |
| smtp | 2k-c50-realistic | cpu_ms_per_msg | 1.42 (1.38–1.43, n=5) | 1.30 (1.27–1.31, n=5) |
| smtp | 2k-c50-realistic | p99_ms | 108 (107–110, n=5) | 82.46 (81.45–82.96, n=5) |
| smtp | 2k-c50-realistic | eld_p99_ms | 16.64 (14.41–18.52, n=5) | 16.15 (15.40–20.56, n=5) |
| smtp | 2k-c50-realistic | rss_max_mb | 301 (300–303, n=5) | 443 (434–444, n=5) |
| smtp | 2k-c50-realistic | loadavg_1m | 1.08 (0.730–1.48, n=5) | 0.960 (0.650–1.37, n=5) |
| outbound | fs-queue | msgs_per_s | 221 (221–222, n=5) | 1347 (1295–1387, n=5) |
| outbound | fs-queue | cpu_ms_per_msg | 0.500 (0.500–0.500, n=5) | 0.888 (0.577–0.944, n=5) |
| outbound | fs-queue-nofsync | msgs_per_s |  | 3192 (2931–3222, n=5) |
| outbound | fs-queue-nofsync | cpu_ms_per_msg |  | 0.481 (0.474–0.534, n=5) |
| outbound | memory-queue | msgs_per_s |  | 2659 (2653–2715, n=5) |
| outbound | memory-queue | cpu_ms_per_msg |  | 0.465 (0.463–0.468, n=5) |
| mailbox | 1-account | delivered_msgs_per_s |  | 311 (306–317, n=5) |
| mailbox | 1-account | smtp_msgs_per_s |  | 470 (468–481, n=5) |
| mailbox | 1-account | cpu_ms_per_msg |  | 2.33 (2.29–2.48, n=5) |
| mailbox | 1-account | drain_ms |  | 4679 (4630–4824, n=5) |
| mailbox | 1-account | errors |  | 0.000 (0.000–0.000, n=5) |
| mailbox | 1-account-queue-nofsync | delivered_msgs_per_s |  | 479 (474–493, n=5) |
| mailbox | 1-account-queue-nofsync | smtp_msgs_per_s |  | 1259 (1194–1309, n=5) |
| mailbox | 1-account-queue-nofsync | cpu_ms_per_msg |  | 2.17 (2.13–2.20, n=5) |
| mailbox | 1-account-queue-nofsync | drain_ms |  | 16010 (13770–16792, n=5) |
| mailbox | 1-account-queue-nofsync | errors |  | 0.000 (0.000–0.000, n=5) |
| mailbox | 8-account | delivered_msgs_per_s |  | 296 (282–308, n=5) |
| mailbox | 8-account | smtp_msgs_per_s |  | 482 (476–484, n=5) |
| mailbox | 8-account | cpu_ms_per_msg |  | 2.89 (2.66–3.08, n=5) |
| mailbox | 8-account | drain_ms |  | 5819 (5069–6727, n=5) |
| mailbox | 8-account | errors |  | 0.000 (0.000–0.000, n=5) |
| mailbox | 8-account-queue-nofsync | delivered_msgs_per_s |  | 411 (372–428, n=5) |
| mailbox | 8-account-queue-nofsync | smtp_msgs_per_s |  | 1315 (1018–1317, n=5) |
| mailbox | 8-account-queue-nofsync | cpu_ms_per_msg |  | 2.43 (2.42–2.74, n=5) |
| mailbox | 8-account-queue-nofsync | drain_ms |  | 20428 (15576–22134, n=5) |
| mailbox | 8-account-queue-nofsync | errors |  | 0.000 (0.000–0.000, n=5) |
| imap | select | wall_ms |  | 24.51 (24.21–24.90, n=5) |
| imap | select | cpu_ms |  | 24.99 (24.25–25.23, n=5) |
| imap | select | block_ms |  | 12.90 (12.57–13.25, n=5) |
| imap | select-rev2 | wall_ms |  | 24.31 (24.10–24.62, n=5) |
| imap | select-rev2 | cpu_ms |  | 24.29 (24.10–24.59, n=5) |
| imap | select-rev2 | block_ms |  | 12.89 (12.58–13.15, n=5) |
| imap | examine | wall_ms |  | 24.34 (24.21–24.47, n=5) |
| imap | examine | cpu_ms |  | 24.38 (24.06–24.73, n=5) |
| imap | examine | block_ms |  | 13.22 (12.61–13.27, n=5) |
| imap | status | wall_ms |  | 14.01 (13.79–14.89, n=5) |
| imap | status | cpu_ms |  | 13.99 (13.78–14.83, n=5) |
| imap | status | block_ms |  | 12.43 (12.13–12.68, n=5) |
| imap | fetch-flags | wall_ms |  | 372 (364–407, n=5) |
| imap | fetch-flags | cpu_ms |  | 406 (368–613, n=5) |
| imap | fetch-flags | block_ms |  | 5.12 (2.82–6.95, n=5) |
| imap | search-subject | wall_ms |  | 74.45 (72.38–80.54, n=5) |
| imap | search-subject | cpu_ms |  | 43.74 (39.43–55.57, n=5) |
| imap | search-subject | block_ms |  | 24.65 (24.30–25.87, n=5) |
| imap | search-from | wall_ms |  | 43.11 (42.76–43.28, n=5) |
| imap | search-from | cpu_ms |  | 35.78 (34.59–38.72, n=5) |
| imap | search-from | block_ms |  | 23.69 (22.72–23.79, n=5) |
| imap | search-message-id | wall_ms |  | 15.37 (14.82–16.59, n=5) |
| imap | search-message-id | cpu_ms |  | 12.72 (12.38–13.44, n=5) |
| imap | search-message-id | block_ms |  | 11.00 (10.74–12.07, n=5) |
| imap | search-unseen | wall_ms |  | 92.80 (89.28–101, n=5) |
| imap | search-unseen | cpu_ms |  | 96.52 (88.80–173, n=5) |
| imap | search-unseen | block_ms |  | 8.18 (8.12–8.99, n=5) |
| imap | search-body-rare | wall_ms |  | 30.28 (30.15–30.73, n=5) |
| imap | search-body-rare | cpu_ms |  | 29.37 (29.01–32.88, n=5) |
| imap | search-body-rare | block_ms |  | 21.29 (21.09–21.58, n=5) |
| imap | search-text-rare | wall_ms |  | 30.46 (30.29–30.58, n=5) |
| imap | search-text-rare | cpu_ms |  | 29.23 (29.03–29.30, n=5) |
| imap | search-text-rare | block_ms |  | 21.15 (20.92–22.05, n=5) |
| imap | search-body-common | wall_ms |  | 354 (346–370, n=5) |
| imap | search-body-common | cpu_ms |  | 134 (124–178, n=5) |
| imap | search-body-common | block_ms |  | 66.23 (64.51–75.78, n=5) |
| imap | idle-session | rss_kb |  | 0.384 (0.384–0.384, n=1) |
| imap | idle-session | heap_kb |  | 21.77 (21.77–21.77, n=1) |
| imap | budgets | failed |  | 1.00 (1.00–1.00, n=1) |
| imaptest | stress-10-clients | commands |  | 224551 (224551–224551, n=1) |
| imaptest | stress-10-clients | commands_per_s |  | 749 (749–749, n=1) |
| imaptest | stress-10-clients | errors |  | 0.000 (0.000–0.000, n=1) |

## Errors

- smtp 2k-c50-noop50 v4 rep 0: no greeting on 127.0.0.1:40502 after 20000 ms
- smtp 2k-c50-noop50 v4 rep 3: no greeting on 127.0.0.1:40502 after 20000 ms
- imap budgets v4 rep 0: budgets missed: fetch-flags event-loop block
