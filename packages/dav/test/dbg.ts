const ics = (uid: string, o: any = {}) => ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//t//EN','BEGIN:VEVENT',`UID:${uid}`,'DTSTAMP:20260101T000000Z','DTSTART:20260601T100000Z','DTEND:20260601T110000Z',`SUMMARY:${o.summary??'M'}`, ...(o.organizer?[`ORGANIZER:mailto:${o.organizer}`]:[]), ...(o.attendees??[]).map(([w,p]: string[])=>`ATTENDEE;PARTSTAT=${p}:mailto:${w}`),'END:VEVENT','END:VCALENDAR',''].join('\r\n')

import { sharingServer, email } from './sharing-server.ts'
const x = await sharingServer()
try {
  const r1 = await x.dav('alice', 'MKCALENDAR', '/dav/calendars/alice/c1/')
  console.log('mk', r1.status)
  console.log('put', (await x.dav('alice', 'PUT', '/dav/calendars/alice/c1/e.ics', ics('e'), {'content-type':'text/calendar'})).status)
  const r = await x.dav('bob', 'PUT', '/dav/calendars/alice/c1/e.ics', ics('e', {summary:'x'}), {'content-type':'text/calendar'})
  console.log('bob put', r.status, await r.text())
  const h = await x.dav('bob', 'PROPFIND', '/dav/calendars/alice/', undefined, {depth:'1'})
  console.log('bob home', h.status, await h.text())
  console.log('erin default', (await x.dav('erin', 'PROPFIND', '/dav/calendars/erin/', undefined, {depth:'1'})).status)
  await x.share('erin', 'bob' as never, { calendar: 'iw' })
  const v = await x.sharing.openGroupware(await x.actor('bob'), 'erin' as never)
  console.log('template', await v.accountRights('calendar'), (await v.collections('calendar')).map(c => [c.name, c.myRights]))
  console.log('byname', await v.collectionByName('calendar', 'default'))
  const p = await x.dav('bob', 'PUT', '/dav/calendars/erin/default/i.ics', ics('i', { organizer: email('erin'), attendees: [[email('carol'), 'NEEDS-ACTION']] }), {'content-type':'text/calendar'})
  console.log('bob invite', p.status, await p.text())
} finally { await x.stop() }
