/* PDF to PageLeaf article. Text is rebuilt from page layout, then flows through the same
   sanitize / EPUB pipeline as web articles. Pure layout logic is separate from pdf.js loading. */
const JUNK_TITLE=/^(untitled|printmgr file|microsoft word|document\d*|slide \d+)\b|\.(docx?|indd|qxd|pdf|pmd|tex|pptx?)$|\s(of|the|and|a|an|to|in|for|on|with)$/i;
const TERMINAL=/[.!?:;"”’)\]]$/;
const SYMBOL_BULLET=/^[•●▪◦‣·]\s*/;
const MARKER=/^(?:[-–—]\s|\(?\d{1,2}[.)]\s|\([a-z]\)\s)/;
const CAPTION=/^(?:source|sources|note|notes|figure|fig\.|table|chart|exhibit|photo|image)\b/i;
const SEPARATOR=/^(?:(?:\*\s*){3,}|[-–—_=]{3,})$/;
const fail=(message,code)=>Object.assign(new Error(message),{code});
const esc=value=>String(value).replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]));
const median=values=>{const s=[...values].sort((a,b)=>a-b);return s.length?s[Math.floor(s.length/2)]:0;};

export function isPDFURL(value){try{return /\.pdf$/i.test(new URL(value).pathname);}catch{return false;}}
export function isPDFBytes(bytes){
  const head=new TextDecoder('latin1').decode(bytes.subarray(0,1024));
  return head.includes('%PDF-');
}

/* ---- style runs: [{t,b,i}] keep bold/italic through line joins, hyphen repair and rendering ---- */
const runsText=runs=>runs.map(r=>r.t).join('');
function pushRun(runs,t,b,i){if(!t)return;const last=runs.at(-1);if(last&&last.b===b&&last.i===i)last.t+=t;else runs.push({t,b,i});}
// A separating space joins the surrounding style only when both sides agree, so tags never swallow it.
function addSpace(runs,b,i){const last=runs.at(-1);if(!last)return;if(last.b===b&&last.i===i)last.t+=' ';else runs.push({t:' ',b:false,i:false});}
function dropLastChar(runs){const last=runs.at(-1);if(!last)return;last.t=last.t.slice(0,-1);if(!last.t)runs.pop();}
const plainRuns=text=>[{t:text,b:false,i:false}];
function runsHTML(runs){
  const merged=[];
  for(const r of runs){if(!r.t)continue;const last=merged.at(-1);if(last&&last.b===r.b&&last.i===r.i)last.t+=r.t;else merged.push({...r});}
  return merged.map(r=>{
    if((!r.b&&!r.i)||!r.t.trim())return esc(r.t);
    const [,lead,core,trail]=/^(\s*)([\s\S]*?)(\s*)$/.exec(r.t);
    let html=esc(core);if(r.i)html=`<em>${html}</em>`;if(r.b)html=`<strong>${html}</strong>`;
    return esc(lead)+html+esc(trail);
  }).join('');
}
/* If nearly everything is bold (or italic) that is the typeface, not emphasis. */
function dropDominantStyles(pages){
  const total=pages.reduce((n,p)=>n+p.items.reduce((m,i)=>m+i.str.trim().length,0),0)||1;
  const dominant=['bold','italic'].filter(k=>pages.reduce((n,p)=>n+p.items.reduce((m,i)=>m+(i[k]?i.str.trim().length:0),0),0)/total>0.6);
  return dominant.length?pages.map(p=>({...p,items:p.items.map(i=>({...i,...Object.fromEntries(dominant.map(k=>[k,false]))}))})):pages;
}

/* ---- columns ---- */
const textLen=items=>items.reduce((n,i)=>n+i.str.trim().length,0);
/* A gutter is a vertical band, in the middle of the page, that almost no line crosses, with real prose on both sides.
   Tables also have empty bands between their cells, but their halves are short rows of labels and numbers, not
   sentences, so each side must hold several lines of at least ~25 characters. */
function findGutter(rows){
  if(rows.length<12)return null;
  const h=median(rows.map(r=>r.h))||10;
  const lo=Math.min(...rows.map(r=>r.items[0].x)),hi=Math.max(...rows.map(r=>r.items.reduce((m,i)=>Math.max(m,i.x+i.w),0)));
  const span=hi-lo;if(span<h*12)return null;
  const cover=new Int32Array(Math.ceil(span)+2);
  for(const row of rows){
    // merge words into runs so ordinary word gaps are not mistaken for an empty band
    const runs=[];for(const i of row.items){const last=runs.at(-1);if(last&&i.x-last[1]<0.5*h)last[1]=Math.max(last[1],i.x+i.w);else runs.push([i.x,i.x+i.w]);}
    for(const [a,b] of runs)for(let x=Math.max(0,Math.floor(a-lo));x<=Math.min(cover.length-1,Math.ceil(b-lo));x+=1)cover[x]+=1;
  }
  const limit=Math.max(1,Math.floor(rows.length*0.12));
  let best=null,start=null;
  for(let x=Math.floor(span*0.2);x<=Math.ceil(span*0.8)+1;x+=1){
    const empty=x<=Math.ceil(span*0.8)&&cover[x]<=limit;
    if(empty&&start===null)start=x;
    if(!empty&&start!==null){if(x-start>=0.6*h&&(!best||x-start>best[1]-best[0]))best=[start,x];start=null;}
  }
  if(!best)return null;
  const g0=lo+best[0],g1=lo+best[1],mid=(g0+g1)/2;
  let left=0,right=0,crossing=0;
  for(const row of rows){
    if(row.items.some(i=>i.x<g1&&i.x+i.w>g0)){crossing+=1;continue;}
    if(textLen(row.items.filter(i=>i.x+i.w/2<mid))>=25)left+=1;
    if(textLen(row.items.filter(i=>i.x+i.w/2>=mid))>=25)right+=1;
  }
  return left>=6&&right>=6&&crossing<=limit*1.5+2?{g0,g1,mid}:null;
}
/* Rows in reading order with a flow id. Rows that cross the gutter (headlines, full-width notes) are their own flow;
   between them, the left column is read in full, then the right. Each flow is later treated like a separate text
   area: a paragraph may continue from one flow into the next only the way it continues across a page break. */
function orderRows(rows){
  const gutter=findGutter(rows);
  if(!gutter)return rows.map(row=>({row,flow:0}));
  const out=[];let flow=0,region=[],spanFlow=null;
  const withItems=(row,items)=>items.length?{y:row.y,h:Math.max(...items.map(i=>i.h)),items}:null;
  const flush=()=>{
    const left=region.map(x=>x.left).filter(Boolean),right=region.map(x=>x.right).filter(Boolean);
    if(left.length){flow+=1;for(const r of left)out.push({row:r,flow});}
    if(right.length){flow+=1;for(const r of right)out.push({row:r,flow});}
    region=[];
  };
  for(const row of rows){
    // Spanning means reaching clearly past the gutter on both sides (a headline). A word that merely pokes into the band is
    // assigned to its column by its centre, so skewed scans with ragged margins keep their columns.
    if(row.items.some(i=>i.x<gutter.g0-0.5*row.h&&i.x+i.w>gutter.g1+0.5*row.h)){
      if(region.length){flush();spanFlow=null;}
      if(spanFlow===null){flow+=1;spanFlow=flow;}
      out.push({row,flow:spanFlow});
    }else{
      spanFlow=null;
      region.push({left:withItems(row,row.items.filter(i=>i.x+i.w/2<gutter.mid)),right:withItems(row,row.items.filter(i=>i.x+i.w/2>=gutter.mid))});
    }
  }
  flush();
  return out;
}

/* ---- lines ---- */
function buildLines(pageData,pageIndex){
  const items=pageData.items.filter(i=>i.str).sort((a,b)=>b.y-a.y||a.x-b.x);
  const solid=items.filter(i=>i.str.trim());
  const rows=[];
  for(const item of solid){
    const row=rows.find(r=>Math.abs(r.y-item.y)<=Math.max(2,0.5*Math.max(r.h,item.h)));
    if(row){row.items.push(item);row.h=Math.max(row.h,item.h);}else rows.push({y:item.y,h:item.h,items:[item]});
  }
  rows.forEach(r=>r.items.sort((a,b)=>a.x-b.x));
  return orderRows(rows).map(({row,flow})=>{
    row.items.sort((a,b)=>a.x-b.x);
    // Whitespace-only items carry real spaces that the measured gap can miss.
    const spaceAt=items.filter(i=>!i.str.trim()&&Math.abs(i.y-row.y)<=Math.max(2,0.5*row.h)).map(i=>i.x);
    const cells=[];let prev=null;
    for(const item of row.items){
      const gap=prev?item.x-(prev.x+prev.w):0,b=Boolean(item.bold),i=Boolean(item.italic);
      if(!prev||gap>2.5*row.h)cells.push({runs:[{t:item.str.trim(),b,i}],x:item.x,x1:item.x+item.w});
      else{
        const cell=cells[cells.length-1];
        const spaced=/\s$/.test(prev.str)||/^\s/.test(item.str)||gap>0.15*row.h||spaceAt.some(x=>x>=prev.x+prev.w-0.5&&x<=item.x+0.5);
        if(spaced)addSpace(cell.runs,b,i);
        pushRun(cell.runs,item.str.trim(),b,i);cell.x1=item.x+item.w;
      }
      prev=item;
    }
    for(const cell of cells){
      const last=cell.runs.at(-1);last.t=last.t.replace(/(?:\s*\.){4,}\s*$/,'').trimEnd();
      cell.runs=cell.runs.filter(r=>r.t);cell.text=runsText(cell.runs).trim();
    }
    const kept=cells.filter(c=>c.text);
    const runs=[];kept.forEach((c,n)=>{if(n)addSpace(runs,c.runs[0].b,c.runs[0].i);c.runs.forEach(r=>pushRun(runs,r.t,r.b,r.i));});
    return {page:pageIndex,col:flow,y:row.y,h:row.h,x0:row.items[0].x,x1:row.items.at(-1).x+row.items.at(-1).w,cells:kept,runs,text:kept.map(c=>c.text).join(' '),pageHeight:pageData.height};
  }).filter(l=>l.text);
}

function stripRunningText(lines,pageCount){
  const key=l=>l.text.toLowerCase().replace(/\d+/g,'#').replace(/\s+/g,' ').trim();
  const inMargin=l=>l.y>=l.pageHeight*0.9||l.y<=l.pageHeight*0.08;
  const seen=new Map();
  for(const l of lines)if(inMargin(l)){const k=key(l);(seen.get(k)||seen.set(k,new Set()).get(k)).add(l.page);}
  const threshold=Math.max(2,Math.ceil(pageCount*0.3));
  return lines.filter(l=>{
    if(!inMargin(l))return true;
    if(/^(?:page\s+)?[-–]?\s*\d{1,4}\s*[-–]?$/i.test(l.text))return false;
    return (seen.get(key(l))?.size||0)<threshold;
  });
}


// A heading is words; a line of digits and punctuation (a smeared table row) is not, however tall its box.
const mostlyLetters=text=>{const chars=text.replace(/\s/g,'');return chars.length>0&&(chars.match(/\p{L}/gu)||[]).length/chars.length>=0.6;};
const wordsOf=text=>text.split(/\s+/).filter(Boolean).length;
/* Bold run-in section titles are the same size as body text, so size cannot find them.
   A short unpunctuated line standing alone before a real paragraph is one. */
function promoteLabels(blocks){
  const chars=b=>b.runs?runsText(b.runs).trim().length:0;
  const share=key=>blocks.reduce((n,b)=>n+(b.runs?b.runs.filter(r=>r[key]).reduce((m,r)=>m+r.t.trim().length,0):0),0)/(blocks.reduce((n,b)=>n+chars(b),0)||1);
  const boldIsRare=share('b')<0.3,italicIsRare=share('i')<0.3;
  const allStyled=(b,key)=>b.runs.every(r=>!r.t.trim()||r[key]);
  return blocks.map((b,i)=>{
    const next=blocks[i+1];
    const label={type:'h',level:3,size:0,text:b.text,kind:'label',page:b.page,box:b.box};
    // A title is words and starts with a capital or a digit-led word; a line of figures, or one starting lower-case, is a fragment.
    if(b.type==='p'&&b.text.length>=3&&!CAPTION.test(b.text)&&mostlyLetters(b.text)&&!/^\p{Ll}/u.test(b.text)){
      // Bold is direct evidence of a title: a short all-bold block before more text, even if it ends in a full stop.
      if(boldIsRare&&wordsOf(b.text)<=12&&allStyled(b,'b')&&(next?.type==='p'||next?.type==='li'))return label;
      // An all-italic subheading ("A Recap of 1999") has no closing punctuation; an italic sentence is a quotation.
      if(italicIsRare&&wordsOf(b.text)<=10&&!TERMINAL.test(b.text)&&allStyled(b,'i')&&(next?.type==='p'||next?.type==='li'))return label;
      if(wordsOf(b.text)<=10&&!TERMINAL.test(b.text)&&next?.type==='p'&&wordsOf(next.text)>=15)return label;
    }
    return b;
  });
}
/* A large heading that recurs (a letterhead at the top of every letter) marks a boundary, not a section. */
function foldLetterheads(blocks){
  const counts=new Map(),pagesOf=new Map();
  for(const b of blocks)if(b.type==='h'){
    const k=b.text.toLowerCase();counts.set(k,(counts.get(k)||0)+1);
    (pagesOf.get(k)||pagesOf.set(k,new Set()).get(k)).add(b.page);
  }
  // A heading on nearly every page (a header that sat outside the margin zone) is page furniture: drop it. A letterhead
  // recurs once per letter, several pages apart.
  const running=new Set();
  for(const [k,set] of pagesOf){
    const pages=[...set].sort((a,b)=>a-b),gaps=pages.slice(1).map((p,i)=>p-pages[i]);
    if(pages.length>=8&&median(gaps)<=1.2)running.add(k);
  }
  // Bold labels repeat legitimately ('Legal footnotes'), so they need many more repeats before they count as boilerplate.
  // Report-type headings ("Annual Letter") repeat by design but are the boundaries themselves, never boilerplate.
  return blocks.filter(b=>!(b.type==='h'&&!mastKind(b)&&running.has(b.text.toLowerCase())))
    .map(b=>b.type==='h'&&!mastKind(b)&&counts.get(b.text.toLowerCase())>=(b.kind==='label'?5:3)?{type:'hr',fold:true,page:b.page}:b);
}
function normalizeLevels(blocks){
  const sections=blocks.filter(b=>b.type==='h'&&b.kind!=='chapter');
  const min=Math.min(...sections.map(b=>b.level));
  return Number.isFinite(min)&&min!==2?blocks.map(b=>b.type==='h'&&b.kind!=='chapter'?{...b,level:b.level-(min-2)}:b):blocks;
}

/* ---- collections: letters become chapters ---- */
const SALUTATION=/^(?:to (?:our|the|all) [\p{L}, ]{0,60}?(?:share(?:holders|owners)|partners|customers|members|investors)|dear (?:fellow )?(?:share(?:holders|owners)|partners|friends|investors|members))\b[^.?!]{0,80}:$/iu;
function yearCounts(blocks){
  const counts=new Map();
  for(const b of blocks)for(const y of ((b.text||'')+' '+(b.rows?b.rows.flat().join(' '):'')).match(/\b(?:19[89]\d|20[0-4]\d)\b/g)||[])counts.set(+y,(counts.get(+y)||0)+1);
  return counts;
}
/* Letters run in time order, so choose the years that fit the text best subject to never going backwards: a 2003
   letter that quotes "the 1997 letter" cannot be 1997 if its neighbours are 2002 and 2004. Years mentioned once
   are too weak to count. */
function assignYears(parts){
  const options=parts.map(part=>[...yearCounts(part)]);
  let states=new Map([[0,{score:0,picks:[]}]]);
  for(const choices of options){
    const next=new Map();
    const put=(key,score,picks)=>{const cur=next.get(key);if(!cur||score>cur.score)next.set(key,{score,picks});};
    for(const [last,state] of states){
      put(last,state.score,[...state.picks,null]);
      // Annual letters follow each other, so a year one after the previous letter's is mildly preferred.
      for(const [year,count] of choices)if(year>=last)put(year,state.score+count+(year===last+1?0.75:0),[...state.picks,year]);
    }
    states=next;
  }
  const picks=[...states.values()].sort((a,b)=>b.score-a.score)[0].picks;
  // A run of the same year followed by a later one is annual letters that all discuss that year: spread them only
  // when the next dated letter leaves exactly the right number of years.
  for(let i=1;i<picks.length;i+=1){
    if(picks[i]===null||picks[i]!==picks[i-1])continue;
    let k=i;while(k<picks.length&&picks[k]===picks[i-1])k+=1;
    const base=picks[i-1],run=k-(i-1);
    if(picks[k]&&picks[k]-base===run)for(let m=1;m<run;m+=1)picks[i-1+m]=base+m;
    i=k-1;
  }
  // Undated letters between two dated ones are filled in only when exactly one assignment fits.
  for(let i=0;i<picks.length;i+=1){
    if(picks[i]!==null)continue;
    let j=i;while(j<picks.length&&picks[j]===null)j+=1;
    const before=picks[i-1],after=picks[j];
    if(before&&after&&after-before===j-i+1)for(let k=i;k<j;k+=1)picks[k]=before+(k-i)+1;
    i=j;
  }
  return picks;
}
// A signature block is a short run of capitalised words ("Jeffrey P. Bezos", possibly with a title line joined on).
// It is recognised by its first three words, because the same name recurs at the end of every letter.
function signatureKey(b){
  if(b.type!=='p')return null;
  const words=b.text.split(/\s+/).filter(Boolean);
  if(words.length<2||words.length>12)return null;
  if(words.filter(w=>/^(?:\/s\/|\p{Lu}|and$|of$|the$|&$)/u.test(w)).length<words.length*0.75)return null;
  const head=words.filter(w=>w!=='/s/').slice(0,3);
  return head.length>=2&&head.every(w=>/^\p{Lu}[\p{L}.'’-]*$/u.test(w))?head.join(' '):null;
}
/* A document holding several letters opens each with a salutation (or a repeated letterhead). Splitting needs at
   least three, so a single letter is never cut up. Titles come from the year the letter talks about most. */
const REPORT_AT_END=/\b((?:Interim|Annual|Year[- ]End|Half[- ]Year|Quarterly|INTERIM|ANNUAL|YEAR[- ]END|HALF[- ]YEAR|QUARTERLY)\s+(?:Letter|Report|LETTER|REPORT))\.?$/;
// A heading line ends with the report type; consecutive same-size lines ("Company / Partnership / Annual Letter")
// often arrive merged, so only the end of a short heading is checked. In body text it must be the whole line.
const mastKind=b=>{
  if(b.type!=='h'&&b.type!=='p')return null;
  const n=wordsOf(b.text);if(b.type==='p'&&n>6||b.type==='h'&&n>12)return null;
  return REPORT_AT_END.exec(b.text)?.[1]||null;
};
const MONTHS='January|February|March|April|May|June|July|August|September|October|November|December';
// "Interim Letter" + the period the report covers, read from the first dated line ("To June 30th, 2005").
function mastheadTitle(part,kind){
  const text=part.slice(0,14).map(b=>b.text||(b.rows?b.rows.flat().join(' '):'')).join(' ');
  const m=new RegExp(`\\b(${MONTHS})\\s+(?:\\d{1,2}(?:st|nd|rd|th)?,?\\s+)?((?:19|20)\\d\\d)\\b`).exec(text);
  const label=kind.replace(/\.$/,'');
  return m?`${label}, ${m[1]} ${m[2]}`:label;
}
const chapterBlock=(text,page)=>({type:'h',level:1,kind:'chapter',text,page});
const uniqueTitles=titles=>{const seen=new Map();return titles.map(t=>{const n=(seen.get(t)||0)+1;seen.set(t,n);return n>1?`${t} (${n})`:t;});};

function splitChapters(input){
  // Mastheads ("Interim Letter", "Annual Letter") are the most explicit boundary; the repeated letterhead above them is boilerplate.
  const plain=input.filter(b=>!b.fold);
  // A masthead opens its page (anything above it was a letterhead, already removed); a heading that merely ends in "Annual Report" mid-page is not one.
  const opensPage=i=>{for(let k=i-1;k>=0&&plain[k].page===plain[i].page;k-=1)if(!((plain[k].type==='h'||plain[k].type==='p')&&wordsOf(plain[k].text)<=6&&!TERMINAL.test(plain[k].text.replace(/\.$/,''))))return false;return true;};
  const mast=plain.flatMap((b,i)=>mastKind(b)&&opensPage(i)?[i]:[]);
  if(mast.length>=3){
    const parts=mast.map((c,n)=>plain.slice(c,mast[n+1]??plain.length));
    const lead=plain.slice(0,mast[0]);
    const titles=uniqueTitles(parts.map(part=>mastheadTitle(part.slice(1),mastKind(part[0]).replace(/\b\p{L}/gu,c=>c.toUpperCase()))));
    const out=parts.map((part,n)=>[chapterBlock(titles[n],part[0].page),...part.slice(1)]);
    if(lead.reduce((n,b)=>n+(b.text?wordsOf(b.text):0),0)>=40)out.unshift([chapterBlock('Introduction',lead[0].page),...lead]);
    else if(lead.length)out[0].splice(1,0,...lead);
    return out.flat();
  }
  const blocks=input;
  let cuts=blocks.flatMap((b,i)=>b.type==='p'&&SALUTATION.test(b.text)&&(i===0||blocks[i-1].page<b.page||blocks[i-1].type==='hr')?[i]:[]),fold=false;
  // The same name standing alone at the end of several letters is a signature: whatever follows it (past any
  // short title line such as "Chief Executive Officer") opens the next letter, even if that letter has no salutation.
  const names=new Map();for(const b of blocks){const k=signatureKey(b);if(k)names.set(k,(names.get(k)||0)+1);}
  const signatureCuts=blocks.flatMap((b,i)=>{
    const k=signatureKey(b);
    if(!k||names.get(k)<3)return [];
    let j=i+1;while(blocks[j]?.type==='p'&&!SALUTATION.test(blocks[j].text)&&(wordsOf(blocks[j].text)<=4||(wordsOf(blocks[j].text)<=10&&!TERMINAL.test(blocks[j].text))))j+=1;
    return j<blocks.length?[j]:[];
  });
  if(signatureCuts.length>=2)cuts=[...new Set([...cuts,...signatureCuts])].sort((a,b)=>a-b);
  // A chapter far shorter than the collection's typical letter is trailing matter (a footnote, a P.S., a dated note
  // after the signature), not a letter: it stays with the previous one.
  const lengthOf=(c,next)=>blocks.slice(c,next).reduce((w,b)=>w+(b.text?wordsOf(b.text):0),0);
  const prune=list=>{
    const lengths=list.map((c,n)=>lengthOf(c,list[n+1]));
    const floor=Math.max(25,0.2*median(lengths));
    return list.filter((c,n)=>n===list.length-1||lengths[n]>=floor);
  };
  cuts=prune(cuts);
  if(cuts.length<3){cuts=blocks.flatMap((b,i)=>b.fold?[i]:[]);fold=true;if(cuts.length<3)return blocks;}
  const parts=cuts.map((c,n)=>blocks.slice(fold?c+1:c,cuts[n+1]??blocks.length)).filter(part=>part.length);
  const lead=blocks.slice(0,cuts[0]);
  const intro=lead.reduce((n,b)=>n+(b.text?wordsOf(b.text):0),0)>=40;
  if(lead.length&&!intro)parts[0]=[...lead,...parts[0]];
  const years=assignYears(parts);
  const titles=uniqueTitles(parts.map((part,n)=>years[n]?`${years[n]} Letter`:`Letter ${n+1}`));
  const titled=parts.map((part,n)=>[chapterBlock(titles[n],part[0].page),...part]);
  if(lead.length&&intro)titled.unshift([chapterBlock('Introduction',lead[0].page),...lead]);
  return titled.flat();
}

/* Recognised tables are only trustworthy when their rows agree about how many cells they have: a dropped number or label
   shifts every later value into the wrong column. Rows that disagree mean the structure is unreliable. */
export function isReliableTable(rows){
  const counts=new Map();for(const r of rows)counts.set(r.length,(counts.get(r.length)||0)+1);
  const [mode,n]=[...counts].sort((a,b)=>b[1]-a[1]||b[0]-a[0])[0]||[0,0];
  return mode>=2&&n/rows.length>=0.85;
}
/* Pages shown as images (recognition could not read them) go back into the flow where their page sits. */
function withPageFigures(blocks,pages){
  const figs=pages.map((p,i)=>p.figure?{type:'figure',src:p.figure,alt:`Page ${i+1} (image of the original page)`,page:i}:null).filter(Boolean);
  if(!figs.length)return blocks;
  const out=[...blocks];
  for(const f of figs){let at=0;for(let k=0;k<out.length;k+=1)if(out[k].page!==undefined&&out[k].page<f.page)at=k+1;out.splice(at,0,f);}
  return out;
}
/* A "heading" of dozens of words is display type holding a pull quote or standfirst: it reads as a paragraph. */
const demoteLongHeading=b=>b.type==='h'&&(b.kind==='size'||b.kind==='caps')&&wordsOf(b.text)>30?{type:'p',text:b.text,runs:plainRuns(b.text),page:b.page,box:b.box}:b;
/* OCR drops a low-confidence number now and then, leaving a one-cell fragment that would split one table in two.
   A very short, figure-like paragraph between two tables is a row of that table, not a caption. */
function bridgeTables(blocks){
  const out=[];
  for(let i=0;i<blocks.length;i+=1){
    const b=blocks[i],prev=out.at(-1),next=blocks[i+1];
    const fragment=b.type==='p'&&b.page===prev?.page&&b.page===next?.page&&wordsOf(b.text)<=3&&!/[.!?:;"”’]$/.test(b.text)&&b.text.length<=24;
    if(fragment&&prev?.type==='table'&&next?.type==='table'){
      prev.rows.push([b.text],...next.rows);
      if(prev.box&&next.box)prev.box=unionBox(unionBox(prev.box,b.box),next.box);
      i+=1;continue;
    }
    out.push(b.type==='table'?{...b,rows:[...b.rows]}:b);
  }
  return out;
}

const lineBox=l=>({page:l.page,x0:l.x0,x1:l.x1,top:l.y+l.h,bottom:l.y-0.3*l.h});
const unionBox=(a,b)=>a&&b&&a.page===b.page?{page:a.page,x0:Math.min(a.x0,b.x0),x1:Math.max(a.x1,b.x1),top:Math.max(a.top,b.top),bottom:Math.min(a.bottom,b.bottom)}:(a||b);
/* ---- blocks ---- */
export function layoutToBlocks(pages){
  pages=dropDominantStyles(pages);
  let lines=pages.flatMap((p,i)=>buildLines(p,i));
  lines=stripRunningText(lines,pages.length);
  if(!lines.length)return withPageFigures([],pages);
  // Body size is judged per page: a collection can set one letter larger than the rest, and a single global size
  // would turn all of that letter's prose into headings. Only a page with real prose (a few hundred characters) sets
  // its own size; a table or title page inherits the previous page's, so a small caption is not mistaken for a heading.
  const modeSize=ls=>{const m=new Map();for(const l of ls)if(l.cells.length<2){const k=Math.round(l.h*2)/2;m.set(k,(m.get(k)||0)+l.text.length);}return [...m.entries()].sort((a,b)=>b[1]-a[1])[0]?.[0]||0;};
  const bodyOfPage=[];let carry=modeSize(lines)||12;
  for(let p=0;p<pages.length;p+=1){const here=lines.filter(l=>l.page===p);bodyOfPage[p]=here.filter(l=>l.cells.length<2).reduce((n,l)=>n+l.text.length,0)>=500?modeSize(here)||carry:carry;carry=bodyOfPage[p];}
  const bodyLines=lines.filter(l=>l.cells.length<2&&Math.abs(l.h-bodyOfPage[l.page])<=0.5);
  const ratios=[];
  for(let i=1;i<bodyLines.length;i+=1){const dy=bodyLines[i-1].y-bodyLines[i].y,b=bodyOfPage[bodyLines[i].page];if(bodyLines[i-1].page===bodyLines[i].page&&dy>0&&dy<3*b)ratios.push(dy/b);}
  // Line pitch as a multiple of body size, capped at 1.4em: if every gap on a page is a paragraph gap the median alone would hide them.
  const pitchRatio=Math.min(median(ratios)||1.2,1.4);
  // Left margin per page: leftmost position that many body lines share (indents are rarer).
  const leftOf=new Map(),rightOf=new Map();
  const flowKey=l=>`${l.page}:${l.col}`;
  for(const key of new Set(bodyLines.map(flowKey))){
    const here=bodyLines.filter(l=>flowKey(l)===key);if(!here.length)continue;
    const counts=new Map();for(const l of here){const b=Math.round(l.x0/2)*2;counts.set(b,(counts.get(b)||0)+1);}
    leftOf.set(key,Math.min(...[...counts].filter(([,n])=>n>=Math.max(1,here.length*0.2)).map(([b])=>b)));
    const rights=here.map(l=>l.x1).sort((a,b)=>a-b);rightOf.set(key,rights[Math.ceil(0.9*rights.length)-1]);
  }
  const ratioOf=l=>Math.round(l.h/bodyOfPage[l.page]*10)/10;
  const headingSizes=[...new Set(lines.filter(l=>l.h>=bodyOfPage[l.page]*1.12&&l.cells.length<2&&l.text.length<=200).map(ratioOf))].sort((a,b)=>b-a);
  const isCaps=l=>l.text.length<=70&&(l.text.match(/\p{L}/gu)||[]).length>=4&&l.text===l.text.toUpperCase()&&l.cells.length<2;

  const blocks=[];let prev=null,table=null;
  const flushTable=()=>{
    if(!table)return;
    if(table.rows.length>=2)blocks.push({type:'table',rows:table.rows,page:table.page,box:{page:table.page,x0:Math.min(...table.lines.map(l=>l.x0)),x1:Math.max(...table.lines.map(l=>l.x1)),top:Math.max(...table.lines.map(l=>l.y+l.h)),bottom:Math.min(...table.lines.map(l=>l.y-0.3*l.h))}});
    else table.rows.forEach((r,k)=>blocks.push({type:'p',text:r.join(' '),runs:plainRuns(r.join(' ')),page:table.page,box:lineBox(table.lines[k])}));
    table=null;
  };
  for(const l of lines){
    const bodySize=bodyOfPage[l.page],pitch=pitchRatio*bodySize;
    const left=leftOf.get(flowKey(l))??0;
    // A column break is a break in flow, like a page break: line gaps and margins only mean something within one flow.
    const sameFlow=prev&&prev.page===l.page&&prev.col===l.col;
    const gap=sameFlow?prev.y-l.y:Infinity;
    if(l.cells.length>=2&&!(l.h>=bodySize*1.12)){
      if(table&&sameFlow&&gap<=2.2*pitch){table.rows.push(l.cells.map(c=>c.text));table.lines.push(l);}
      else{flushTable();table={rows:[l.cells.map(c=>c.text)],page:l.page,lines:[l]};}
      prev=l;continue;
    }
    flushTable();
    const size=ratioOf(l);
    const bigHeading=l.h>=bodySize*1.12&&l.text.length<=200&&mostlyLetters(l.text);
    const capsHeading=!bigHeading&&isCaps(l)&&(!prev||gap>1.2*pitch||prev.heading);
    if(bigHeading||capsHeading){
      const level=bigHeading?Math.min(4,2+headingSizes.indexOf(size)):3;
      const last=blocks.at(-1);
      if(last?.type==='h'&&prev?.heading&&Math.abs(last.size-size)<=0.2&&sameFlow&&gap<=1.8*l.h){last.text+=` ${l.text}`;last.box=unionBox(last.box,lineBox(l));}
      else blocks.push({type:'h',level,size,text:l.text,kind:bigHeading?'size':'caps',page:l.page,box:lineBox(l)});
      l.heading=true;prev=l;continue;
    }
    if(SEPARATOR.test(l.text)){blocks.push({type:'hr',page:l.page});prev=l;continue;}
    const last=blocks.at(-1);
    const indented=l.x0-left>0.9*bodySize;
    const symbol=SYMBOL_BULLET.test(l.text),marker=symbol||MARKER.test(l.text);
    const lastIsText=last&&(last.type==='p'||last.type==='li');
    // An indent starts a paragraph only if the previous one has ended. Lines wrapped around a drop cap are indented too,
    // but the sentence they belong to is still open: no closing punctuation, a full-width line, no gap.
    const edge=prev&&(rightOf.get(flowKey(prev))??prev.x1),edgeLeft=prev&&(leftOf.get(flowKey(prev))??0);
    const shortPrev=prev&&prev.x1<edge-0.2*(edge-edgeLeft);
    const ended=!lastIsText||!sameFlow||TERMINAL.test(last.text)||shortPrev||gap>1.5*pitch;
    let startNew=!lastIsText||marker||(indented&&last.type!=='li'&&ended);
    if(!startNew){
      // Across a page break a paragraph continues only if it plausibly stopped mid-sentence: no closing punctuation and
      // either the next line is lowercase or the paragraph so far is long. A bare name (a signature) never continues.
      if(!sameFlow)startNew=TERMINAL.test(last.text)||SALUTATION.test(l.text)||!(/^\p{Ll}/u.test(l.text)||wordsOf(last.text)>=8);
      else if(gap>1.5*pitch)startNew=true;
      else{
        startNew=shortPrev&&TERMINAL.test(last.text)&&!(last.type==='li'&&indented);
      }
    }
    if(startNew){
      const runs=l.runs.map(r=>({...r}));
      if(symbol){runs[0].t=runs[0].t.replace(SYMBOL_BULLET,'');if(!runs[0].t)runs.shift();}
      blocks.push({type:symbol?'li':'p',text:runsText(runs),runs,page:l.page,box:lineBox(l)});
    }else{
      if(/\p{L}-$/u.test(last.text)){if(/^\p{Ll}/u.test(l.text))dropLastChar(last.runs);}
      else addSpace(last.runs,l.runs[0].b,l.runs[0].i);
      l.runs.forEach(r=>pushRun(last.runs,r.t,r.b,r.i));
      last.text=runsText(last.runs);last.box=unionBox(last.box,lineBox(l));
    }
    prev=l;
  }
  flushTable();
  return normalizeLevels(splitChapters(foldLetterheads(promoteLabels(bridgeTables(withPageFigures(blocks,pages).map(demoteLongHeading))))));
}

export function renderBlocks(blocks){
  let html='',open=false;
  for(const b of blocks){
    if(b.type==='li'){html+=(open?'':'<ul>')+`<li>${runsHTML(b.runs||plainRuns(b.text))}</li>`;open=true;continue;}
    if(open){html+='</ul>';open=false;}
    html+=b.type==='figure'?`<p><img src="${b.src}" alt="${esc(b.alt)}"/></p>`:b.type==='h'?`<h${b.level}>${esc(b.text)}</h${b.level}>`:b.type==='hr'?'<hr/>':b.type==='table'?`<table><tbody>${b.rows.map(r=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`:`<p>${runsHTML(b.runs||plainRuns(b.text))}</p>`;
  }
  return html+(open?'</ul>':'');
}
export const layoutToHTML=pages=>renderBlocks(layoutToBlocks(pages));

function fileBase(url){
  try{return decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).at(-1)||'').replace(/\.pdf$/i,'').replace(/[_+-]+/g,' ').replace(/\s+/g,' ').trim();}
  catch{return '';}
}
// "Margin of Safety by Seth Klarman.pdf": the usual way people name a downloaded article.
const BY_AUTHOR=/^(.+?)\s+by\s+((?:\p{Lu}[\p{L}.'’-]*)(?:\s+(?:\p{Lu}[\p{L}.'’-]*|and|&|de|van|von|of)){0,5})$/u;
const authorFromURL=url=>BY_AUTHOR.exec(fileBase(url))?.[2]||'';
function titleFromURL(url){
  try{
    const parsed=new URL(url);
    let name=fileBase(url);
    const by=BY_AUTHOR.exec(name);if(by)name=by[1];
    // "2022ltr" alone would be unidentifiable in a library of many PDFs.
    if(name&&parsed.hostname&&!/\s/.test(name)&&name.length<=12)return `${name} (${parsed.hostname.replace(/^www\./,'')})`;
    // Lower-case filenames read badly as book titles; "1997 2020" is a year range.
    const titled=name===name.toLowerCase()?name.replace(/\b\p{L}/gu,c=>c.toUpperCase()):name;
    return titled.replace(/\b((?:19|20)\d\d) ((?:19|20)\d\d)\b/,'$1–$2')||'PDF document';
  }catch{return 'PDF document';}
}

/* When a table is shown as an image, the short lines directly under it (a last row that failed to join, "Total Return",
   a footnote marker) belong to the same picture. Absorb them while they sit inside the table's width, close beneath it,
   and are short; stop at anything that reads like prose. */
function absorbBelow(blocks,index){
  const table=blocks[index];let box={...table.box},count=0;
  const pad=0.15*(box.x1-box.x0);
  for(let j=index+1;j<blocks.length&&count<15;j+=1){
    const b=blocks[j];
    if(!b.box||b.box.page!==box.page||(b.type!=='p'&&b.type!=='h')||/^Table\s+\d/i.test(b.text))break;
    const lineH=Math.max(1,b.box.top-b.box.bottom);
    const inside=b.box.x0>=box.x0-pad&&b.box.x1<=box.x1+pad,near=box.bottom-b.box.top<=4*lineH;
    if(!inside||!near||wordsOf(b.text)>25)break;
    box=unionBox(box,b.box);count+=1;
  }
  return {box,count};
}
export function layoutToArticle(pages,{url,info={},ocrPages=0,figures=new Map(),skippedPages=0}={}){
  let seq=-1;
  // `figures` maps the position of a table (counting tables in reading order) to a cropped image of it from the scan, and
  // how many short blocks beneath it the crop also covers.
  const raw=layoutToBlocks(pages);let blocks=[];
  for(let i=0;i<raw.length;i+=1){
    const b=raw[i];
    if(b.type!=='table'){blocks.push(b);continue;}
    seq+=1;
    const fig=figures.get(seq);
    if(fig){blocks.push({type:'figure',src:fig.src,alt:'Table (image of the original page)',page:b.page});i+=fig.skip;}else blocks.push(b);
  }
  const wordsIn=blocks.reduce((n,b)=>n+(b.text!==undefined?wordsOf(b.text):b.rows?wordsOf(b.rows.flat().join(' ')):0),0);
  const imagePages=pages.filter(p=>p.figure).length;
  if(wordsIn<10&&!blocks.some(b=>b.type==='figure'))throw fail(ocrPages||skippedPages?'Text recognition found no readable text on these pages.':'This PDF has no readable text layer. It looks like scanned images, and text recognition (OCR) is not available here.','NO_TEXT');
  const chapters=blocks.filter(b=>b.type==='h'&&b.kind==='chapter').length;
  // A name signing most letters of a collection is its author, when the file does not say.
  const signers=new Map();for(const b of blocks){const k=signatureKey(b);if(k)signers.set(k,(signers.get(k)||0)+1);}
  const signer=chapters?[...signers].filter(([,n])=>n>=Math.max(3,chapters*0.4)).sort((a,b)=>b[1]-a[1])[0]?.[0]:'';
  const firstHeading=chapters?null:blocks.find(b=>b.type==='h'&&b.kind==='size');
  const metaTitle=String(info.Title||'').trim();
  // With no real title, a company letterhead plus the year the letter discusses beats an opaque filename like "2022ltr".
  const letterhead=blocks.find(b=>b.type==='h'&&b.kind==='caps'&&wordsOf(b.text)<=6);
  const topYear=[...yearCounts(blocks)].sort((a,b)=>b[1]-a[1]||b[0]-a[0])[0]?.[0];
  const fromLetterhead=letterhead&&topYear&&!chapters?`${letterhead.text.toLowerCase().replace(/\b\p{L}/gu,c=>c.toUpperCase())} ${topYear} Letter`:null;
  const nameTitle=titleFromURL(url),usableMeta=metaTitle.length>3&&!JUNK_TITLE.test(metaTitle);
  // Text recognition reads huge display type badly ("The S t"), so for a scanned file a descriptive file name wins.
  const preferName=ocrPages>0&&!usableMeta&&wordsOf(nameTitle)>=3&&!/\([^)]*\.[^)]*\)$/.test(nameTitle);
  const title=usableMeta?metaTitle:preferName?nameTitle:(firstHeading?.text)||fromLetterhead||nameTitle;
  if(preferName){
    // The recognised pieces of that same title, and the byline, would only repeat what the title page already says.
    const words=t=>t.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu,' ').split(/\s+/).filter(Boolean);
    const known=new Set([...words(title),...words(authorFromURL(url)),...words(String(info.Author||''))]);
    while(blocks[0]&&(blocks[0].type==='h'||blocks[0].type==='p')&&wordsOf(blocks[0].text)<=12&&words(blocks[0].text).every(w=>known.has(w)||w==='by'||/^[a-z]$/.test(w)))blocks=blocks.slice(1);
  }
  // The letterhead that supplied the title would only repeat it as the first heading.
  if(title===fromLetterhead&&letterhead)blocks=blocks.filter(b=>b!==letterhead);
  // The title is rendered by the EPUB itself; drop the heading that duplicated it.
  const leading=blocks.findIndex(b=>b.type==='h');
  if(leading>=0&&blocks.slice(0,leading).every(b=>b.type==='h')&&blocks[leading].text===title)blocks.splice(leading,1);
  blocks=normalizeLevels(blocks);
  const empty=pages.filter(p=>!p.figure&&p.items.map(i=>i.str).join('').trim().length<20).length;
  const core=globalThis.Pagebound;
  const box=core.cleanHTML(renderBlocks(blocks),url),stats=core.inspect(box);
  const letters=(box.textContent.match(/\p{L}/gu)||[]);
  const latin=letters.filter(c=>/\p{Script=Latin}/u.test(c)).length;
  const lang=latin/Math.max(1,letters.length)<0.5?'und':(/^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/.test(info.Language||'')?info.Language:'en');
  const host=(()=>{try{return new URL(url).hostname||'Local file';}catch{return 'pdf';}})();
  const warnings=[...stats.warnings,'Converted from a PDF by reading its page layout. Check headings, tables, and footnotes before relying on it; images and charts are not included.'];
  const plural=(n,one,many)=>n===1?one:many;
  if(imagePages)warnings.push(`${imagePages} page${plural(imagePages,'','s')} could not be read reliably (a low-quality scan, handwriting or a chart), so ${plural(imagePages,'it is','they are')} included as ${plural(imagePages,'an image','images')} of the original ${plural(imagePages,'page','pages')}.`);
  if(skippedPages)warnings.push(`${skippedPages} page${plural(skippedPages,'','s')} could not be read reliably and ${plural(skippedPages,'was','were')} left out.`);
  if(figures.size)warnings.push(`${figures.size} table${figures.size===1?'':'s'} from scanned pages ${figures.size===1?'is':'are'} shown as images of the original page, because the recognised cells did not line up.`);
  if(ocrPages)warnings.push(`${ocrPages} of ${pages.length} pages were read with text recognition (OCR) and may contain errors, especially in numbers, names and small print. Tables read from scans are approximate: compare them with the original.`);
  if(empty)warnings.push(`${empty} of ${pages.length} pages had no readable text (blank pages or scanned images).`);
  return {id:crypto.randomUUID(),title,author:String(info.Author||'').trim()||signer||authorFromURL(url)||'',site:host,published:'',url,originalURL:url,html:box.innerHTML,lang,dir:'ltr',savedAt:Date.now(),words:stats.words,warnings,assets:{},extraction:{mode:'pdf',extractor:'pdf-text-v1',status:'review_required',completeVerified:false,accessGated:false,pages:pages.length,...(ocrPages?{ocr:true,ocrPages}:{}),...(imagePages?{imagePages}:{}),...(chapters?{chapters:true,chapterCount:chapters}:{})}};
}

/* ---- OCR ---- */
/* Below this, recognition is guessing (a fax, handwriting, a chart, a smudged slide): measured on real files, legitimate
   scanned prose scores 82-93 and such pages 31-63. Those pages are shown as images instead of invented text. */
const MIN_OCR_CONFIDENCE=72;
const LEGIT_PUNCT=/^[—–\-"“”'’‘.,;:()$%&*•§¶…]+$/u;
// Recognition invents words from illustrations, halftone and speckle. Those are low confidence, symbols, or very short
// tokens, while real short words ("to", "of", "in") score above 90, so the bar rises as the token gets shorter. An
// ordinary lower-case word of four or more letters is believable even at modest confidence ("Poor's" at 40).
function keepOCRWord(w){
  const text=String(w.text||'').trim();if(!text)return false;
  if(!/[\p{L}\p{N}]/u.test(text))return w.conf>=80&&LEGIT_PUNCT.test(text);
  if(/^(.)\1{4,}$/u.test(text))return false;// a ruled line read as characters
  const len=[...text].length;
  const plainWord=len>=4&&/^\p{L}[\p{Ll}’'-]*[.,;:!?”"’)]*$/u.test(text)&&/[aeiouy]/i.test(text);
  return w.conf>=(len<=2?85:len===3?75:plainWord?35:55);
}
const weightedMedian=pairs=>{const sorted=[...pairs].sort((a,b)=>a[0]-b[0]),total=sorted.reduce((n,[,w])=>n+w,0);let seen=0;for(const [v,w] of sorted){seen+=w;if(seen>=total/2)return v;}return 0;};
/* Recognised words → the same positioned items a text layer provides, so one layout engine reads both. Words of one
   OCR line share a baseline (the median of their bottoms) and height; y is flipped into PDF space (origin bottom-left).
   OCR geometry is noisy in ways a text layer is not, so it is cleaned first: line heights are smoothed (a line with
   descenders is not "larger type"), a drop cap is joined to the word it opens, and a lone token stranded far from its
   line (illustration debris) is dropped so it cannot become a fake table cell. */
export function ocrWordsToItems(words,{width,height}){
  const byLine=new Map();
  for(const w of words)if(keepOCRWord(w)){(byLine.get(w.line)||byLine.set(w.line,[]).get(w.line)).push({...w,text:w.text.trim()});}
  const lines=[...byLine.values()].map(ws=>({ws}));
  const lineHeight=l=>median(l.ws.map(w=>w.y1-w.y0));
  const bodyHeight=weightedMedian(lines.map(l=>[lineHeight(l),l.ws.reduce((n,w)=>n+w.text.length,0)]))||1;
  // Drop caps: a single very tall letter. Attach it to the topmost line that starts to its right.
  const caps=[];
  for(const l of lines)l.ws=l.ws.filter(w=>{const cap=(w.y1-w.y0)>1.8*bodyHeight&&[...w.text].length===1&&/\p{L}/u.test(w.text);if(cap)caps.push(w);return !cap;});
  for(const cap of caps){
    const center=l=>median(l.ws.map(w=>(w.y0+w.y1)/2));
    const starts=lines.filter(l=>l.ws.length).map(l=>({l,first:l.ws.reduce((a,b)=>b.x0<a.x0?b:a),top:center(l)}))
      .filter(({first,top})=>first.x0>=cap.x1-0.5*bodyHeight&&top<cap.y1&&top>=cap.y0-0.5*bodyHeight).sort((a,b)=>a.top-b.top)[0];
    if(starts&&/^\p{Ll}/u.test(starts.first.text)){starts.first.text=cap.text+starts.first.text;starts.first.x0=cap.x0;}
  }
  const items=[];
  for(const line of lines){
    let ws=line.ws.sort((a,b)=>a.x0-b.x0);
    const h0=lineHeight({ws});if(!h0)continue;
    // A one- or two-character token with a wide gap to its only neighbour and no strong confidence is debris.
    const stray=(w,neighbour)=>[...w.text].length<=2&&w.conf<97&&Math.abs(w.x0-neighbour.x1)>3*h0&&Math.abs(neighbour.x0-w.x1)>3*h0||false;
    if(ws.length>=3){
      const dropEnds=[];if(stray(ws.at(-1),ws.at(-2)))dropEnds.push(ws.at(-1));if(stray(ws[0],ws[1]))dropEnds.push(ws[0]);
      ws=ws.filter(w=>!dropEnds.includes(w));
    }
    if(!ws.length)continue;
    const ratio=h0/bodyHeight,h=ratio>=0.8&&ratio<=1.25?bodyHeight:h0;
    const baseline=median(ws.map(w=>w.y1));
    for(const w of ws)items.push({str:w.text,x:w.x0,y:height-baseline,h,w:w.x1-w.x0});
  }
  return items;
}

/* ---- pdf.js adapter ---- */
async function loadPdfjs(){
  const pdfjs=await import('./vendor/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdf.worker.min.mjs',import.meta.url).href;
  return pdfjs;
}

const BOLD_NAME=/bold|black|heavy|semibold|demi|(?:^|[-,_ ])bd(?:$|[-,_ ])/i;
const ITALIC_NAME=/italic|oblique|slanted|ital\b|[-,_]it(?:alic)?(?:mt|ps)?$/i;
/* Font weight and slant live in the font, not the text item. Loading the page's operator list resolves them. */
async function fontFlags(page){
  const flags=new Map();
  try{await page.getOperatorList();}catch{return flags;}
  return {get(name){
    if(flags.has(name))return flags.get(name);
    let value={bold:false,italic:false};
    try{
      if(page.commonObjs.has(name)){
        const font=page.commonObjs.get(name),base=String(font.name||'').replace(/^[A-Z]{6}\+/,'');
        value={bold:font.bold===true||BOLD_NAME.test(base),italic:font.italic===true||ITALIC_NAME.test(base)};
      }
    }catch{/* unreadable font: treat as regular */}
    flags.set(name,value);return value;
  }};
}

/* Browser OCR engine: tesseract.js with its worker, WebAssembly core and English model all bundled with the extension,
   so nothing is downloaded and the document never leaves the machine. Returns null anywhere it cannot run (Node, a
   build without the engine), and the caller then reports a scanned PDF as unreadable. */
// About 300 dpi for a letter page: enough detail to read small print without wasting time on huge canvases.
const renderScale=page=>Math.min(3,Math.max(1,2400/page.getViewport({scale:1}).width));
/* Crops a region of a page, re-rendered, as a JPEG data URL: used for tables that recognition could not rebuild. */
function createBrowserSnapshot(doc){
  if(typeof Worker!=='function'||typeof document==='undefined'||!document.createElement)return null;
  return async(n,box,opts={})=>{
    const page=await doc.getPage(n),base=page.getViewport({scale:1}).width;
    const scale=Math.min(renderScale(page),opts.width?opts.width/base:Infinity),viewport=page.getViewport({scale});
    const full=document.createElement('canvas');full.width=Math.round(viewport.width);full.height=Math.round(viewport.height);
    await page.render({canvasContext:full.getContext('2d'),viewport}).promise;
    const pad=Math.round(8*scale),pageHeight=viewport.height/scale;
    const x=Math.max(0,Math.floor(box.x0*scale)-pad),y=Math.max(0,Math.floor((pageHeight-box.top)*scale)-pad);
    const w=Math.min(full.width-x,Math.ceil((box.x1-box.x0)*scale)+2*pad),h=Math.min(full.height-y,Math.ceil((box.top-box.bottom)*scale)+2*pad);
    const crop=document.createElement('canvas');crop.width=Math.max(1,w);crop.height=Math.max(1,h);
    crop.getContext('2d').drawImage(full,x,y,w,h,0,0,w,h);
    const url=crop.toDataURL('image/jpeg',0.85);
    full.width=full.height=crop.width=crop.height=0;
    return url;
  };
}
async function createBrowserOCR(){
  if(typeof Worker!=='function'||typeof document==='undefined'||!document.createElement)return null;
  try{
    const base=new URL('./vendor/',import.meta.url).href;
    if(!globalThis.Tesseract)await new Promise((resolve,reject)=>{const el=document.createElement('script');el.src=`${base}tesseract.min.js`;el.onload=resolve;el.onerror=()=>reject(new Error('OCR engine missing'));document.head.append(el);});
    const worker=await globalThis.Tesseract.createWorker('eng',1,{workerPath:`${base}tesseract-worker.min.js`,corePath:`${base}tesseract-core/tesseract-core-simd-lstm.wasm.js`,langPath:`${base}ocr-lang`,workerBlobURL:false,gzip:true,cacheMethod:'none'});
    const recognise=async page=>{
      const scale=renderScale(page),viewport=page.getViewport({scale});
      const canvas=document.createElement('canvas');canvas.width=Math.round(viewport.width);canvas.height=Math.round(viewport.height);
      const size={width:canvas.width,height:canvas.height};
      await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
      const result=await worker.recognize(canvas,{},{blocks:true});
      canvas.width=canvas.height=0;
      const words=[];let line=0;
      for(const block of result.data.blocks||[])for(const para of block.paragraphs)for(const l of para.lines){
        for(const w of l.words)words.push({text:w.text,conf:w.confidence,x0:w.bbox.x0,y0:w.bbox.y0,x1:w.bbox.x1,y1:w.bbox.y1,line});
        line+=1;
      }
      const chars=words.reduce((n,w)=>n+w.text.trim().length,0)||1;
      const confidence=words.reduce((n,w)=>n+w.conf*w.text.trim().length,0)/chars;
      return Object.assign(ocrWordsToItems(words,size).map(i=>({...i,x:i.x/scale,y:i.y/scale,h:i.h/scale,w:i.w/scale})),{confidence});
    };
    recognise.close=()=>worker.terminate();
    return recognise;
  }catch{return null;}
}

export async function pdfToArticle(bytes,url,{pdfjs,onProgress=()=>{},maxPages=2000,ocr,snapshot}={}){
  const lib=pdfjs||await loadPdfjs();
  const task=lib.getDocument({data:bytes.slice(),isEvalSupported:false,enableXfa:false,disableFontFace:true,useSystemFonts:false,fontExtraProperties:true});
  let doc;
  try{doc=await task.promise;}catch(error){
    if(error?.name==='PasswordException')throw fail('This PDF is password protected.','PDF_ENCRYPTED');
    throw fail(`This file could not be read as a PDF (${error?.message||error}).`,'PDF_INVALID');
  }
  let recognise=null,ocrLoaded=false,ocrPages=0,skippedPages=0;const ocrPageNumbers=new Set();
  let snapper;// resolved lazily: a function, or null when pages cannot be captured here
  const capture=()=>{if(snapper===undefined)snapper=snapshot===false?null:typeof snapshot==='function'?snapshot:createBrowserSnapshot(doc);return snapper;};
  try{
    if(doc.numPages>maxPages)throw fail(`This PDF has ${doc.numPages} pages; PageLeaf converts up to ${maxPages}.`,'PDF_TOO_LARGE');
    const pages=[];
    // OCR is loaded lazily, only if some page has no text layer. `ocr` may be a function (tests), false (off) or unset (browser engine).
    const engine=async()=>{if(!ocrLoaded){ocrLoaded=true;recognise=typeof ocr==='function'?ocr:ocr===false?null:await createBrowserOCR();}return recognise;};
    for(let n=1;n<=doc.numPages;n+=1){
      onProgress(`Reading PDF page ${n} of ${doc.numPages}…`);
      const page=await doc.getPage(n),[x0,y0,x1,y1]=page.view,content=await page.getTextContent();
      let figure=null;
      const items=[],fonts=content.items.some(i=>typeof i.str==='string'&&i.str.trim())?await fontFlags(page):{};
      for(const item of content.items){
        if(typeof item.str!=='string')continue;
        const [a,b,,d,e,f]=item.transform;
        if(Math.abs(b)>0.2*Math.abs(a))continue;// rotated text: watermarks, margin labels
        items.push({str:item.str,x:e-x0,y:f-y0,h:Math.abs(item.height)||Math.abs(d),w:item.width,...(fonts.get?fonts.get(item.fontName):{})});
      }
      if(items.reduce((c,i)=>c+i.str.trim().length,0)<20&&await engine()){
        onProgress(`Recognising text on page ${n} of ${doc.numPages} (scanned page; this takes a few seconds)…`);
        const recognised=await recognise(page,n);
        const confidence=recognised?.confidence??100;
        if(recognised?.length&&confidence>=MIN_OCR_CONFIDENCE){items.push(...recognised);ocrPages+=1;ocrPageNumbers.add(n);}
        else if(recognised?.length){
          // Guessed text would pollute the book: show the page itself instead.
          const take=capture();
          try{figure=take?await take(n,{page:n-1,x0:0,x1:x1-x0,top:y1-y0,bottom:0},{width:1400}):null;}catch{figure=null;}
          if(!figure)skippedPages+=1;
        }
      }
      pages.push({width:x1-x0,height:y1-y0,items,...(figure?{figure}:{})});
      page.cleanup();
    }
    const meta=await doc.getMetadata().catch(()=>({info:{}}));
    // Tables recognised from a scan are often misaligned: where their rows disagree, embed a crop of the page instead.
    const figures=new Map();
    const take=ocrPages?capture():null;
    if(take){
      const planned=layoutToBlocks(pages);let seq=-1;
      for(let i=0;i<planned.length;i+=1){
        const t=planned[i];
        if(t.type!=='table')continue;
        seq+=1;
        if(!t.box||!ocrPageNumbers.has(t.box.page+1)||isReliableTable(t.rows))continue;
        const {box,count}=absorbBelow(planned,i);
        onProgress(`Saving an image of a table on page ${t.box.page+1}…`);
        const src=await take(t.box.page+1,box);
        if(src)figures.set(seq,{src,skip:count});
      }
    }
    return layoutToArticle(pages,{url,info:meta.info||{},ocrPages,figures,skippedPages});
  }finally{recognise?.close?.();await task.destroy();}
}
