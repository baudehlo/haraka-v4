# d1-codec decisions (WP-D1)

Each row: the decision, why, the main alternative, how to change it. The WP-D0 decisions (docs/d0-dav/DECISIONS.md)
stand; these sit below them. "Tolerance" rows are the client quirks the reader accepts.

## Reading iCalendar and vCard

| # | Decision | Why | Main alternative | How to change |
|---|---|---|---|---|
| C1 | Folds are removed on the bytes, before UTF-8 decoding; CRLF, bare LF and bare CR all end a line (tolerance) | some clients fold inside a multi-octet sequence and many write LF | decode, then unfold | `unfoldBytes` |
| C2 | Input that is not valid UTF-8 is decoded as Windows-1252; a BOM is dropped (tolerance) | old vCard exporters write Latin-1 | refuse as `syntax` | `decodeText` |
| C3 | Malformed values of DTSTART, DTEND, DUE, DURATION, RECURRENCE-ID, RRULE, EXRULE, RDATE, EXDATE, TRIGGER, TZOFFSETFROM/TO refuse the object (`date`/`recurrence`); any other malformed value becomes `unknown` and keeps its raw text (tolerance) | the strict ones drive the index and expansion; the rest only need to survive | refuse every malformed value | `ICAL_STRICT` |
| C4 | An unknown TEXT escape (`\x`) keeps its backslash | `C:\dir` in a DESCRIPTION survives | drop the backslash | `unescapeText` |
| C5 | Tolerances: lower-case names, blank lines, VCALENDAR without VERSION/PRODID, DATE values in DATE-TIME properties without VALUE=DATE, an absolute TRIGGER without VALUE=DATE-TIME (RFC 5545 §4's own example), GEO with a comma, extended ISO dates | each is seen from real clients or the RFCs themselves | refuse | `icalProperty`, `values.ts` |
| C6 | vCard without VERSION is read as 3.0; versions other than 3.0/4.0 are `version` errors (tolerance) | the task asks for it; 3.0 is the older, laxer grammar. errors.ts lists VERSION under `required`; that reason is not used | refuse as `required` | `parseVCard` |
| C7 | vCard tolerances: bare parameters (`TEL;CELL:`) are TYPE values; TYPE values are lower-cased and split at commas even inside quotes; dates in either ISO form; a date that does not parse becomes `unknown`; a 3.0 REV holding only a date becomes `date-and-or-time`. Quoted-printable (vCard 2.1) is not decoded | real exports from Apple, Android, Outlook | stricter grammar | `vcardProperty` |
| C8 | vCard 3.0 → 4.0 (D13): TYPE=pref → PREF=1, ENCODING=b media → `data:` URIs with the TYPE as media type, GEO `lat;lon` → `geo:`, Apple X-APPLE-OMIT-YEAR birthdays → `--MM-DD`, X-ADDRESSBOOKSERVER-KIND/MEMBER → KIND/MEMBER. Writing 3.0 reverses each; also `tel:` URIs become text, PREF other than 1 is dropped, dates use the extended form | one 4.0-typed tree; Apple Contacts expects these forms | keep 3.0 values as written | `from3`, `to3` |
| C9 | The jCard `version` property always says 4.0 (the tree's types); the source version is `VCardDocument.version` | the tree is 4.0 by D13 | write the source version into the tree | `parseVCard` |
| C10 | Property groups are kept lower-case and written as read (`item1.EMAIL`) | RFC 7095 says lower-case in jCard; Apple writes lower-case groups | upper-case on output (RFC 7095 SHOULD) | `formatProperty` |

## iCalendar ⇄ JSCalendar (draft-ietf-calext-jscalendar-icalendar-31)

| # | Decision | Why | Main alternative | How to change |
|---|---|---|---|---|
| C11 | Lossless: unconverted properties, parameters and components go to the `iCalendar` property; ids are the draft's UUIDv5 keys (§2.1.4), JSID when set | JMAP edits of DAV-written events keep everything (D15 for calendars) | lossy conversion | `jscal-in.ts` |
| C12 | Alert ids: JSID, else UID, else UUIDv5 of the VALARM's content; a VALARM without UID gets UID = its id when written (the one round-trip deviation, draft Figure 21) | ids stay stable across later conversions | JSID on output | `alarmKey`, `alarmComponent` |
| C13 | VCALENDAR-level properties (CALSCALE, NAME, SOURCE, X-WR-*) have no place in the event view | `ICalendarCodec.toJSCalendar` returns events, not a Group | return a Group (contract change) | `toJSCalendar` |
| C14 | DTEND with DATE-TIME becomes an exact duration in hours (`PT25H`); DTEND with DATE in days | §2.3.14: exact versus nominal | nominal days | `convertEvent` |
| C15 | Overrides become patches diffed to the third level (`participants/<id>/participationStatus`); RDATEs are `{}` or `{duration}` and marked in `convertedProperties` | readable patches; the marker keeps RDATE versus override when converting back | whole-property patches | `diffPatch` |
| C16 | Writing back: an RDATE is a key marked `rdate`, any key of an event without a rule, or (with D2's expander) a key the rule does not generate; an empty patch writes nothing more | without expansion the codec cannot tell; the seam lets D2 decide | always RDATE | `isRdate`, `FromJSCalendarOptions.isRuleInstance` |
| C17 | `updated` → DTSTAMP only (no LAST-MODIFIED); a missing `updated` → the current time | DTSTAMP is required; a second timestamp would change the bytes on every round trip | §3.2 remark: also LAST-MODIFIED | `eventComponent` |
| C18 | SHOW-WITHOUT-TIME is written for every DATE-TIME form, TZID included | the property definition (§4.2.6) allows it; the §3.2 remark that limits it would lose the flag | follow the remark | `eventComponent` |
| C19 | An alert made in JSCalendar gets DESCRIPTION:Reminder (and SUMMARY for EMAIL) | RFC 5545 §3.6.6 requires them | leave the VALARM invalid | `alarmComponent` |
| C20 | A floating absolute TRIGGER is read as UTC (tolerance); DTEND before DTSTART gives `PT0S` | RFC 5545 requires UTC triggers and non-negative spans | refuse | `convertAlarms`, `convertEvent` |
| C21 | A Location from VLOCATION always carries `iCalendar: { name: 'vlocation' }` | §3.5 uses it to write the component back (draft Figure 59) | infer | `convertVLocation` |
| C22 | TZID → IANA: the name, the IANA tail of a path TZID, or a CLDR Windows name; otherwise the TZID is kept as `timeZone` and its VTIMEZONE travels in `iCalendar.components`. Writing an event whose zone is neither IANA nor carried fails `timezone` | §2.1.5; Exchange writes Windows names, Mozilla path names | map by comparing offsets | `ianaZoneFor` |
| C23 | VTIMEZONEs are generated from Node's ICU data: observances found by probing offsets, then a yearly RRULE pair once two full cycles repeat to the end of the range (unbounded rules: ten years) | exact for the event's span; matches what clients expect | ship a tz database | `vtimezone` |
| C24 | `intlTimeZones` is the default `TimeZoneSource`; a DST gap moves forward, an overlap takes the first instant (RFC 5545 §3.3.5) | D0 says Intl/Temporal; Node 24 has full ICU | `@js-temporal/polyfill` (D2 may swap it) | `IndexOptions.timeZones` |

## vCard ⇄ JSContact (RFC 9555, RFC 9982)

| # | Decision | Why | Main alternative | How to change |
|---|---|---|---|---|
| C25 | Ids are positional (`email1`, `phone2`, ...); PROP-ID is written only when an id differs from its position | a vCard round trip adds nothing; JMAP-made ids still survive. RFC 9555 §3.1 says PROP-ID MUST always be set | PROP-ID on every property | `Out.emit` |
| C26 | Unconsumed parameters (group and unknown TYPE values included) go to `vCardParams`; FN and UID with parameters are also kept in `vCardProps` and reused while their value is unchanged | lossless (D15) | drop them | `leftover`, `takeShadow` |
| C27 | LANGUAGE/ALTID and PHONETIC alternatives stay in `vCardProps`, not `localizations` (Figures 3–5) | lossless and simple; JMAP Contacts clients rarely edit localizations | build `localizations` | `toJSContact` |
| C28 | GEO and TZ properties stay in `vCardProps` instead of joining an Address | §2.8.3 leaves the grouping to the implementation; lossless | merge into addresses | `toJSContact` |
| C29 | A NICKNAME list becomes one Nickname per value, written back one per line | JSContact has one name per Nickname | join with commas | `toJSContact` |
| C30 | N is written with 5 components unless an RFC 9554 component is used (Figure 51 shows 8); ADR with 7 or 18 | older 4.0 readers expect 5/7 | always the RFC 9554 form | `nValue`, `adrValue` |
| C31 | A TEL holding a `tel:` URI is written with VALUE=uri (Figure 50 shows none) | RFC 6350 §6.4.1 SHOULD | keep TEL text | `fromJSContact` |
| C32 | X-ABLabel becomes `label` of the object in its group; new labels get fresh `itemN` groups | Apple Contacts (§2.11.11) | drop labels | `toJSContact`, `Out.newGroup` |
| C33 | No `uid` is generated for a vCard without UID (RFC 9982); the index uses the object name | D0 `CardIndex.uid` | generate one | `cardIndex` |

## Index and validation

| # | Decision | Why | Main alternative | How to change |
|---|---|---|---|---|
| C34 | Without D2's expander a recurring event indexes its first instance, RDATEs and overrides; COUNT rules have `end: null`; UNTIL gives `UNTIL + length + 1 day` (an upper bound) | expansion is D2's; null/upper bounds keep queries correct (candidates) | expand here | `calendarIndex`, `createICalendarCodec({ expander })` |
| C35 | A TZID the zone source cannot resolve indexes as floating (`floating: true`, re-checked by the caller, D12) | VTIMEZONE evaluation is D2's | evaluate VTIMEZONE here | `timeOf` |
| C36 | Alarm REPEAT is expanded into triggers, at most 1000 per alarm | the alarm scheduler reads the index only | first trigger only | `alarmsOf` |
| C37 | `parseObject` also refuses DTEND with DURATION, DUE with DURATION, a component without UID (`required`) and two components with the same RECURRENCE-ID (`recurrence`); an unsupported component or iTIP method is `GW_UNSUPPORTED`; iTIP messages may omit DTSTART (RFC 5546) | RFC 5545 §3.6 MUST NOTs; ambiguous data cannot be indexed | accept and pick one | `validateCalendar` |

## Tests and oracles

| # | Decision | Why | Main alternative | How to change |
|---|---|---|---|---|
| C38 | The RFC and draft examples are extracted into `test/fixtures/rfc-corpus.json` and checked in both directions; errata and deviations are listed in the tests with the reason | the examples are the agreed meaning; a deviation that stops applying fails the test | hand-picked examples | the `DEVIATIONS` tables |
| C39 | `node-ical` and `ical-generator` are devDependency oracles under fast-check; double quotes are left out of node-ical's alphabet because it strips them | 09 §5; black-box only | no third-party oracle | `codec-oracle.test.ts` |
