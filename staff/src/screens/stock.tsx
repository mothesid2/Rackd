import { useEffect, useRef, useState } from 'react';
import { defaultPack, formatStock, packStructure, type Pack } from '../../../src/shared/packs.ts';
import { ago, Do, Icon, Page, State, useApp, useLoad } from '../app';

interface Item { location_id: string; barcode: string; name: string; category: string | null; vendor: string | null; price: number; cost?: number; quantity: number; reorder_point: number | null; updated_at: string; level: 'ok' | 'low' | 'zero'; packs: Pack[] }
const LEVEL = { ok: '', low: 'Low', zero: 'Out' };
export function Stock({ level = '' }: { level?: string }) {
  const app = useApp(), { me } = app, [search, setSearch] = useState(''), [term, setTerm] = useState(''), [cat, setCat] = useState(''), [lv, setLv] = useState(level), [loc, setLoc] = useState(me.open_entry?.location_id || me.locations[0]?.id || ''), [more, setMore] = useState<Item[]>([]), [end, setEnd] = useState(false), foot = useRef<HTMLDivElement>(null), busy = useRef(false);
  useEffect(() => { const t = setTimeout(() => setTerm(search.trim()), 250); return () => clearTimeout(t); }, [search]);
  useEffect(() => { if (!me.open_entry) void app.store.get<string>('place').then((p) => { if (p && me.locations.some((l) => l.id === p)) setLoc(p); }); }, []);       // the store they last clocked in at
  const args = { p_location: loc || null, p_search: term || null, p_category: cat || null, p_level: lv || null, p_limit: 100 }, first = useLoad<Item[]>('ta_inventory', args), cats = useLoad<string[]>('ta_categories'), items = [...(first.data ?? []), ...more];
  useEffect(() => { setMore([]); setEnd(false); }, [JSON.stringify(args), first.data]);
  useEffect(() => { const el = foot.current; if (!el) return; const o = new IntersectionObserver(async (e) => {
    if (!e[0].isIntersecting || busy.current || end || items.length < 100) return; busy.current = true;
    try { const next = await app.rpc<Item[]>('ta_inventory', { ...args, p_offset: items.length }); setMore((m) => [...m, ...next]); if (next.length < 100) setEnd(true); } catch { setEnd(true); } finally { busy.current = false; }
  }, { rootMargin: '600px' }); o.observe(el); return () => o.disconnect(); });
  return <Page title="Stock"><div className="searchbar"><input type="search" inputMode="search" placeholder="Search name or barcode" aria-label="Search name or barcode" value={search} onChange={(e) => setSearch(e.target.value)} />
      <Do kind="iconbtn boxed" label="Scan a barcode" run={async () => { const code = await app.native.scan(); if (code) setSearch(code); }}><Icon name="scan" /></Do></div>
    <div className="filters">{me.locations.length > 1 && <select aria-label="Store" value={loc} onChange={(e) => setLoc(e.target.value)}>{me.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>}
      <select aria-label="Category" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">All categories</option>{cats.data?.map((c) => <option key={c}>{c}</option>)}</select>
      <select aria-label="Stock level" value={lv} onChange={(e) => setLv(e.target.value)}><option value="">Any level</option><option value="low">Low or out</option><option value="zero">Out of stock</option></select></div>
    <State of={first} empty={first.data?.length === 0 && 'No items match.'}><div className="list long">{items.map((i) => <button key={i.location_id + i.barcode} className="row" onClick={() => app.go(`/inventory/${i.location_id}/${encodeURIComponent(i.barcode)}`)}><span className="row-main"><b>{i.name}</b><small>{formatStock(i.quantity, defaultPack(i.packs))}</small></span>{i.level !== 'ok' && <span className={`tag ${i.level}`}>{LEVEL[i.level]}</span>}</button>)}</div></State><div ref={foot} /></Page>;
}
export function StockItem({ loc, code }: { loc: string; code: string }) {
  const app = useApp(), l = useLoad<Item[]>('ta_inventory', { p_location: loc, p_search: code, p_limit: 5 }), i = l.data?.find((x) => x.barcode === code) ?? l.data?.[0];
  return <Page title={i?.name ?? 'Item'} back><State of={l} empty={l.data?.length === 0 && 'This item is not in stock records any more.'}>{i && <section className="card">{i.level !== 'ok' && <p className={`tag ${i.level}`}>{i.level === 'low' ? 'Low stock' : 'Out of stock'}</p>}
    <dl className="sum"><div className="strong"><dt>On hand</dt><dd>{formatStock(i.quantity, defaultPack(i.packs))}</dd></div><div><dt>Reorder point</dt><dd>{i.reorder_point ?? 'Not set'}</dd></div><div><dt>Price</dt><dd>{app.me ? new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' }).format(i.price) : ''}</dd></div>{i.cost !== undefined && <div><dt>Cost</dt><dd>{new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 4 }).format(i.cost)}</dd></div>}
      <div><dt>Category</dt><dd>{i.category ?? 'None'}</dd></div><div><dt>Vendor</dt><dd>{i.vendor ?? 'None'}</dd></div>{i.packs.length > 0 && <div><dt>Packs</dt><dd>{packStructure(i.packs)}</dd></div>}<div><dt>Barcode</dt><dd>{i.barcode}</dd></div></dl><p className="small">Updated {ago(i.updated_at, app.me.timezone)}. Quantities can be changed only on the register.</p></section>}</State></Page>;
}
