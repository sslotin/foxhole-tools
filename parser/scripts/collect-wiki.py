"""Cache published English wiki infobox revisions; compare by codeName, not fuzzy names."""
from pathlib import Path
import argparse,json,re,unicodedata,csv,time,collections
from urllib.parse import quote
import requests
import mwparserfromhell as mw
repo = Path(__file__).resolve().parents[2]
cli = argparse.ArgumentParser(description=__doc__)
cli.add_argument('--metadata', type=Path, default=repo/'parser/data/metadata.json')
cli.add_argument('--output', type=Path, required=True, help='Use a new directory for each wiki snapshot; an existing directory resumes the same snapshot.')
args = cli.parse_args()
root = args.output.resolve()
root.mkdir(parents=True, exist_ok=True)
api='https://foxhole.wiki.gg/api.php'
s=requests.Session(); s.headers.update({'User-Agent':'FoxholeTools-metadata-audit/1.0 (read-only; cached batches)'})
meta=json.loads(args.metadata.read_text()); cache=root/'pages';cache.mkdir(exist_ok=True)
def request(p):
 for i in range(3):
  try:
   resp=s.get(api,params={**p,'action':'query','format':'json','formatversion':2},timeout=15);resp.raise_for_status();r=resp.json()
   if 'error' in r:raise ValueError(r['error'])
   return r
  except (ValueError,requests.RequestException):
   if i==2:raise
   time.sleep(1+i)
def normalize(x):return ' '.join(unicodedata.normalize('NFKC',x).translate(str.maketrans({'“':'"','”':'"','’':"'",'–':'-','‑':'-','_':' '})).casefold().split())
def chunks(a,n):return [a[i:i+n] for i in range(0,len(a),n)]
ids=set(); listing=root/'infobox-ids.json';
if listing.exists():ids.update(json.loads(listing.read_text()))
else:
 for kind in ['Item','Vehicle','Structure','Custom']:
  par={'list':'embeddedin','eititle':f'Template:{kind} Infobox','einamespace':0,'eilimit':500}
  while True:
   r=request(par);ids.update(x['pageid'] for x in r['query']['embeddedin'])
   if 'continue' not in r:break
   par.update(r['continue'])
 listing.write_text(json.dumps(sorted(ids)))
def save(r):
 for v in r.get('query',{}).get('pages',[]):
  if 'revisions' not in v: continue
  rev=v['revisions'][0]; obj={'id':v['pageid'],'title':v['title'],'revid':rev['revid'],'time':rev['timestamp'],'text':rev['slots']['main']['content']}; (cache/f'{v["pageid"]}.json').write_text(json.dumps(obj,ensure_ascii=False))
par={'prop':'revisions','rvslots':'main','rvprop':'ids|timestamp|content'}
for batch in chunks([i for i in sorted(ids) if not (cache/f'{i}.json').exists()],35):save(request({**par,'pageids':'|'.join(map(str,batch))}));time.sleep(.12)
# Also resolve display names, including redirects and pages that don't use any infobox.
redirects=root/'title-lookup.json'
if not redirects.exists():
 lookup={}; names=sorted({v['displayName'] for v in meta.values() if v.get('displayName') and '|' not in v['displayName']})
 for batch in chunks(names,40):
  r=request({**par,'titles':'|'.join(batch),'redirects':1});save(r);q=r['query']; remap={x['from']:x['to'] for k in ('normalized','redirects') for x in q.get(k,[])};pages={v['title']:v.get('pageid') for v in q['pages']}
  for name in batch:
   t=name;seen=set()
   while t in remap and t not in seen:seen.add(t);t=remap[t]
   lookup[name]=pages.get(t)
  time.sleep(.12)
 redirects.write_text(json.dumps(lookup,ensure_ascii=False))
lookup=json.loads(redirects.read_text());boxes=[];pages={}
for p in cache.glob('*.json'):
 v=json.loads(p.read_text());pages[v['id']]=v['title']; doc=mw.parse(v['text']);
 for t in doc.filter_templates():
  kind=normalize(str(t.name)).removeprefix('template:');
  if kind not in {'vehicle infobox','structure infobox','item infobox','custom infobox'}:continue
  fields={normalize(str(k.name)).replace(' ','_'):re.sub(r'<!--.*?-->','',str(k.value),flags=re.S).strip() for k in t.params};fields={k:w for k,w in fields.items() if w and w!='-'}
  boxes.append({**{k:v[k] for k in ('id','title','revid','time')},'kind':kind,'fields':fields})
(root/'infoboxes.json').write_text(json.dumps(boxes,ensure_ascii=False)); bycode=collections.defaultdict(list); byid=collections.defaultdict(list)
for i,b in enumerate(boxes):
 byid[b['id']].append(i)
 # codename, not article name, is the authoritative key. Do not merge tier infoboxes.
 if c:=b['fields'].get('codename'):bycode[c.strip().casefold()].append(i)
rows=[];conflicts=[]
for c,v in meta.items():
 name=v['displayName']; idx=bycode[c.casefold()]; pid=lookup.get(name)
 if len(idx)==1:status='code'; box=idx[0]
 elif len(idx)>1:
  same=[i for i in idx if boxes[i]['id']==pid]; candidates=same or idx
  if len(candidates)==1:status='code+title';box=candidates[0]
  else:status='ambiguous-code';box=None
 elif pid:
  matched=byid.get(pid,[]); same=[i for i in matched if not boxes[i]['fields'].get('codename') and normalize(boxes[i]['fields'].get('name',pages[pid]))==normalize(name)]
  box=None;status='title-only' if not matched or len(same)==1 else 'title-conflict'
 else:box=None;status='unmatched'
 if box is not None: pid=boxes[box]['id']
 rows.append({'code':c,'entity':v['itemType'],'hidden':bool(v.get('inFamily')),'name':name,'status':status,'page':pages.get(pid,''),'id':pid,'box':box,'candidates':'; '.join(dict.fromkeys(boxes[i]['title'] for i in (idx or byid.get(pid,[]))))})
(root/'matches.json').write_text(json.dumps(rows,ensure_ascii=False)); print('Indexed',len(ids),'transcluding pages;',len(boxes),'infoboxes; matches:',collections.Counter(r['status'] for r in rows),flush=True)
with (root/'fields.tsv').open('w') as f:
 w=csv.writer(f,delimiter='\t'); w.writerow(['codeName','wiki_title','revision','wiki_template','wiki_field','wiki_value'])
 for r in rows:
  if r['box'] is None: continue
  b=boxes[r['box']]
  for key,value in b['fields'].items(): w.writerow([r['code'],b['title'],b['revid'],b['kind'],key,value.replace('\n',' ')])
with (root/'matches.tsv').open('w') as f:
 w=csv.writer(f,delimiter='\t');w.writerow(['codeName','entity','hidden_tier','display_name','match','wiki_url','revision','candidate_pages']);
 for r in rows:
  box=r['box'];w.writerow([r['code'],r['entity'],r['hidden'],r['name'],r['status'],('https://foxhole.wiki.gg/wiki/'+quote(r['page'].replace(' ','_'))) if r['page'] else '',boxes[box]['revid'] if box is not None else '',r['candidates']])
