import { Page, useApp } from '../app';
import { Channels, Feed, Reports } from './feed';
import { People, Sales, TeamHours } from './lead';
import { Count, Counts } from './counts';
import { DeleteAccount, Document, Documents, Inbox, More, Settings } from './more';
import { ScheduleScreen } from './schedule';
import { Shrink } from './shrink';
import { Stock, StockItem } from './stock';
import { Time } from './time';

const Missing = () => { const app = useApp(); return <Page title="Not found"><p>This page does not exist, or you do not have access to it.</p><button className="btn" onClick={() => app.go('/time')}>Go to Time</button></Page>; };
export function screen(path: string) {
  const [p, q] = path.split('?'), a = p.split('/').filter(Boolean).map(decodeURIComponent), query = new URLSearchParams(q ?? '');
  switch (a[0] ?? 'time') {
    case 'time': return <Time />;
    case 'schedule': return <ScheduleScreen trades={a[1] === 'trades'} />;
    case 'feed': return a[1] === 'reports' ? <Reports /> : a[1] ? <Feed key={a[1]} id={a[1]} /> : <Channels />;
    case 'inventory': return a[2] ? <StockItem loc={a[1]} code={a[2]} /> : <Stock level={query.get('level') ?? ''} />;
    case 'counts': return a[1] ? <Count key={a[1]} uid={a[1].toLowerCase()} /> : <Counts />;
    case 'shrink': return <Shrink />;
    case 'more': return <More />;
    case 'inbox': return <Inbox />;
    case 'documents': return a[1] ? <Document id={a[1]} name={query.get('name') ?? 'Tax document'} /> : <Documents />;
    case 'people': return <People />;
    case 'hours': return <TeamHours />;
    case 'sales': return <Sales />;
    case 'settings': return a[1] === 'delete' ? <DeleteAccount /> : <Settings />;
    default: return <Missing />;
  }
}
