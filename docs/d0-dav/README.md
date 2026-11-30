# WP-D0: the calendars and contacts interface freeze

Types and interfaces D1–D9 build against (research 09 §7). Runtime code is limited to error classes, service refs,
URL and sync-token helpers, the privilege sets, `etagOf`, `indexWindow`, `isExclusion`, the `dav.ini` shape and the
well-known redirect mounts. Decisions: [DECISIONS.md](DECISIONS.md); open choices for review:
[decisions-needed.md](decisions-needed.md); requests to other owners: [requests.md](requests.md); state:
[STATUS.md](STATUS.md).

Dependency order (no cycles): `core` ← `groupware` ← `store` (table types), `dav` (with `config`, `haraka`).
`deliver` and `jmap` do not depend on either yet; D6 and D7 add those edges.

## @haraka/groupware

**Owns:** the store contract, the parsed-object schemas, the codec and expander interfaces, iTIP/iMIP and the JMAP
Calendars surface. Depends on `@haraka/core` only.

| File | Main types |
| --- | --- |
| `ids.ts` | `CollectionId`, `ObjectId`, `Etag`, `ScheduleTag`, `SyncToken` (bigint, one counter per account), `etagOf(bytes)` |
| `errors.ts` | `GroupwareError` (`GW_*` codes, each mapped to an HTTP status/DAV precondition and a JMAP SetError), `InvalidDataReason`, `UidConflictError` (carries the existing resource) |
| `store.ts` | `GroupwareService` (`open(account)`, `verify`), `GroupwareStore` (collections, `put`/`get`/`getById`/`delete`/`move` with `Precondition` and Schedule-Tag, `query`, `changesSince`, `token`, `watch`), `Collection`/`CollectionSpec`/`CollectionPatch`, `StoredObject`, `GroupwareQuery`/`QueryHit`, `GroupwareChanges`, `GroupwareOrigin`, `GroupwareBeacon`, `groupwareServiceRef` |
| `parsed.ts` | `ParsedObject` = `ParsedCalendar` (jCal, JSCalendar events, `CalendarIndex`) or `ParsedCard` (jCard, JSContact `Card`, `CardIndex`); `InstanceSpan`, `RecurrenceSummary`, `AlarmTrigger`, `ParsedItip` |
| `content-line.ts` | the parse tree: jCal (RFC 7265) and jCard (RFC 7095) tuples, `VCardDocument` with the source version |
| `jscalendar.ts` | JSCalendar 2.0 (draft-ietf-calext-jscalendarbis-24): `JSCalendarEvent`, `JSCalendarGroup`, `Participant`, `Location`, `VirtualLocation`, `Link`, `Alert` + triggers, `RecurrenceRule`, `NDay`, `Relation`, `PatchObject`, the `iCalendar` conversion property (draft-ietf-calext-jscalendar-icalendar-31 §5.1) |
| `jscontact.ts` | JSContact `Card` (RFC 9553, version 2.0 per RFC 9982) with RFC 9555 `vCardProps`/`vCardParams`/`vCardName` |
| `codec.ts` | `ICalendarCodec`, `VCardCodec`, `GroupwareParser` (the one parse-and-validate entry before `put`), `RecurrenceExpander`, `ExpandedInstance`, `TimeZoneSource`, `IndexOptions`, `indexWindow(now)` |
| `itip.ts` | `ItipMessage`, `ImipOutbound`/`ImipRecipientResult`, `ImipInbound`/`ImipInboundResult`, `ScheduleStatus`, `ImipService` + `imipServiceRef`, `ImipHooks` (`imip_send`, `imip_sent`, `imip_receive`, `imip_received`) over `ImipContext` |
| `jmap-calendars.ts` | draft-ietf-jmap-calendars-35: capabilities, the method → capability table, `Calendar`, `CalendarRights`, `CalendarEvent`, `ParticipantIdentity`, `CalendarEventNotification`, `CalendarAlert`, `BusyPeriod`, the extra arguments of each method, filters, sort properties, errors |

**Built on by:** D1 (codecs), D2 (expander, index), D3 (store drivers), D4–D6 (DAV, scheduling), D7 (JMAP Calendars,
Contacts on the store), D8 (webmail through JMAP).

**Open:** time-zone data source (Temporal vs `@js-temporal/polyfill`) is D2's; JMAP Tasks has no types (JSCalendar
2.0 reserves Task).

## @haraka/dav

**Owns:** the DAV service contract. D4 adds `davService` (a `DavServiceFactory`) to this package.

| File | Contents |
| --- | --- |
| `paths.ts` | the URL layout (`/dav/principals/<account>/`, `/dav/calendars/<account>/<collection>/<name>`, `/dav/addressbooks/…`), `DavPath`, `parseDavPath`, `davHref`, the reserved `inbox`/`outbox` names, RFC 6578 sync-token URIs (`syncTokenUri`, `parseSyncToken`) |
| `privileges.ts` | `DavPrivilege` (Clark names), `DavResourceType`, `resourceType(path)`, `currentUserPrivileges(resource, 'owner' \| 'authenticated')`, `supportedPrivileges(resource)` (the DAV:supported-privilege-set tree), `NS` |
| `service.ts` | `DAV_COMPLIANCE` (the DAV header), `DavServiceOptions` (test seams), `DavServiceFactory`, `wellKnownMounts()` (RFC 6764 301 redirects) |
| `config.ts` | `davConfigShape` (`dav.ini`: limits, index window, default collection names, scheduling policy) |

The service mounts `/dav` with `auth: 'user'` and authenticates through s-auth's `webAuthServiceRef`
(`verifyRequest`: Basic with app passwords, Bearer, or the webmail cookie).

**Built on by:** D4 (WebDAV core + CardDAV), D5 (CalDAV), D6 (scheduling), D9 (autoconfig `.mobileconfig` CalDAV/CardDAV
payloads and SRV records point at these URLs).

## @haraka/store (addition)

`core/groupware-tables.ts`: `GroupwareTables` and its rows (`GroupwareAccountRow`, `CollectionRow`, `ObjectRow`,
`InstanceRow`, `GroupwareChangeRow`), the synchronous row interface the memory and SQLite drivers implement under a
groupware engine (D3), as `Tables` is for mail. Postgres implements `GroupwareStore` itself.

## Sources (clean-room)

RFC 4918, 3744, 5397, 5689, 6578, 6764, 4791, 6352, 6638, 5545, 5546, 6047, 7265, 7095, 7809, 7986, 6350, 2426, 9553,
9555, 9982, 9610, 8620; draft-ietf-jmap-calendars-35, draft-ietf-calext-jscalendarbis-24,
draft-ietf-calext-jscalendar-icalendar-31 (fetched from the IETF archive 2026-11-30). No server source code was read.
