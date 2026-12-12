import {test} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import purify from 'dompurify';
import JSZip from 'jszip';
Promise.withResolvers??=function(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const dom=new JSDOM('',{url:'https://example.com/'});
globalThis.document=dom.window.document;globalThis.XMLSerializer=dom.window.XMLSerializer;globalThis.DOMParser=dom.window.DOMParser;
globalThis.DOMPurify=purify(dom.window);globalThis.JSZip=JSZip;
await import('../src/core.js');
const {fetchArticle}=await import('../src/load.js');
const {isPDFURL,isPDFBytes,layoutToHTML,layoutToArticle,pdfToArticle,ocrWordsToItems,layoutToBlocks,isReliableTable}=await import('../src/pdf.js');

// A page is {width,height,items:[{str,x,y,h,w}]}; y grows upward as in PDF user space.
const W=600,H=800,BODY=12,PITCH=14,LEFT=60,INDENT=24;
function line(text,y,{x=LEFT,h=BODY}={}){return {str:text,x,y,h,w:text.length*h*0.5};}
function page(items){return {width:W,height:H,items};}
// Lay out lines top-down starting at y0; "" in the list leaves a blank line.
function column(lines,{y0=700,x=LEFT}={}){
  const out=[];let y=y0;
  for(const entry of lines){
    if(entry===''){y-=PITCH;continue;}
    const opts=typeof entry==='string'?{}:entry;const text=typeof entry==='string'?entry:entry.text;
    out.push(line(text,y,{x:opts.indent?x+INDENT:(opts.x??x),h:opts.h??BODY}));y-=opts.h&&opts.h>BODY?opts.h+10:PITCH;
  }
  return out;
}
const body=html=>new dom.window.DOMParser().parseFromString(`<body>${html}</body>`,'text/html').body;
const texts=(html,sel='p')=>[...body(html).querySelectorAll(sel)].map(n=>n.textContent);

test('detects PDF by URL path and by magic bytes',()=>{
  assert.equal(isPDFURL('https://www.berkshirehathaway.com/letters/2022ltr.pdf'),true);
  assert.equal(isPDFURL('https://example.com/Letters.PDF?download=1#page=2'),true);
  assert.equal(isPDFURL('https://example.com/article.html'),false);
  assert.equal(isPDFURL('not a url'),false);
  assert.equal(isPDFBytes(new TextEncoder().encode('%PDF-1.6\n')),true);
  assert.equal(isPDFBytes(new TextEncoder().encode('<html>')),false);
});

test('wrapped lines join into paragraphs; first-line indent starts a new paragraph',()=>{
  const items=column([
    {text:'We believe the best investments are made patiently',indent:true},'and with a clear view of the downside risks.',
    {text:'A second paragraph begins here after an indent',indent:true},'and continues on the next line.',
  ]);
  const html=layoutToHTML([page(items)]);
  assert.deepEqual(texts(html),['We believe the best investments are made patiently and with a clear view of the downside risks.','A second paragraph begins here after an indent and continues on the next line.']);
});

test('a blank-line gap starts a new paragraph even without indentation',()=>{
  const items=column(['First paragraph line one runs the full width of the measure.','and first paragraph line two ends here.','','Second paragraph has no indent but follows a blank line.','and carries on to a second line.']);
  assert.deepEqual(texts(layoutToHTML([page(items)])),['First paragraph line one runs the full width of the measure. and first paragraph line two ends here.','Second paragraph has no indent but follows a blank line. and carries on to a second line.']);
});

test('end-of-line hyphenation is repaired; real hyphens before capitals survive',()=>{
  const items=column(['The compounding effect of reinvested earn-','ings is the central idea. Not to be confused with Rolls-','Royce or the long-term view.']);
  const [p]=texts(layoutToHTML([page(items)]));
  assert.match(p,/reinvested earnings is/);assert.match(p,/Rolls-Royce/);assert.match(p,/long-term view/);
});

test('larger type becomes a heading; wrapped heading lines merge; sizes map to h2 then h3',()=>{
  const items=column([{text:'A Very Long Chapter Title That',h:20},{text:'Wraps To Two Lines',h:20},'Body text that follows the chapter heading goes here.','',{text:'Subsection',h:15},'More body text under the subsection heading here.']);
  const html=layoutToHTML([page(items)]);
  assert.deepEqual(texts(html,'h2'),['A Very Long Chapter Title That Wraps To Two Lines']);
  assert.deepEqual(texts(html,'h3'),['Subsection']);
  assert.equal(texts(html).length,2);
});

test('repeating running headers and page numbers are removed from every page',()=>{
  const pages=[1,2,3,4].map(n=>page([
    line('BERKSHIRE HATHAWAY INC. ANNUAL LETTER',770),
    ...column([`Unique body sentence ${'abcd'[n-1]} fills this line with real prose text.`,'and more real prose continues on the following line here.'],{y0:700}),
    line(String(n),30),
  ]));
  const html=layoutToHTML(pages);
  assert.doesNotMatch(body(html).textContent,/ANNUAL LETTER/);
  assert.deepEqual(texts(html).filter(t=>/^\d+$/.test(t)),[]);
  assert.equal(texts(html).length,4);assert.match(body(html).textContent,/Unique body sentence c/);
});

test('a paragraph split across a page break is rejoined',()=>{
  const first=page(column(['Opening paragraph that ends cleanly at the bottom of page one.','','This paragraph is cut in half by the page and the sentence',]));
  const second=page(column(['continues at the top of page two without any indent.','','A new paragraph follows.']));
  assert.deepEqual(texts(layoutToHTML([first,second])),['Opening paragraph that ends cleanly at the bottom of page one.','This paragraph is cut in half by the page and the sentence continues at the top of page two without any indent.','A new paragraph follows.']);
});

test('dot-leader rows become a real table with every cell preserved',()=>{
  const row=(label,a,b,y)=>[line(`${label} . . . . . . . . . . . . . . . . . . .`,y),line(a,y,{x:360}),line(b,y,{x:470})];
  const items=[...column(['Berkshire performance versus the index over the period.']),...row('1965',"49.5",'10.0',640),...row('1966','(3.4)','(11.7)',626),...row('1967','13.3','30.9',612)];
  const html=layoutToHTML([page(items)]);
  const rows=[...body(html).querySelectorAll('tr')].map(tr=>[...tr.children].map(c=>c.textContent));
  assert.deepEqual(rows,[['1965','49.5','10.0'],['1966','(3.4)','(11.7)'],['1967','13.3','30.9']]);
});

test('text is escaped, never injected as markup',()=>{
  const html=layoutToHTML([page(column(['Prose with <script>alert(1)</script> & "quotes" stays inert text on the line.']))]);
  assert.equal(body(html).querySelector('script'),null);assert.match(body(html).textContent,/<script>alert\(1\)<\/script> & "quotes"/);
});

test('article metadata: PDF title wins unless it is junk; otherwise the first heading; author kept',()=>{
  const pages=[page(column([{text:'Real Heading On Page One',h:20},'Some body prose follows the heading on the first page.','and one more line of prose to look natural.']))];
  const junk=layoutToArticle(pages,{url:'https://example.com/a/2022ltr.pdf',info:{Title:'printmgr file',Author:'Warren E. Buffett'}});
  assert.equal(junk.title,'Real Heading On Page One');assert.equal(junk.author,'Warren E. Buffett');
  const good=layoutToArticle(pages,{url:'https://example.com/a/2022ltr.pdf',info:{Title:'Chairman’s Letter 2022'}});
  assert.equal(good.title,'Chairman’s Letter 2022');
  const none=layoutToArticle([page(column(['Plain prose with no heading at all on this single page.','continued here on the second line of text.']))],{url:'https://example.com/docs/Nomad_Letter-2004.pdf',info:{}});
  assert.equal(none.title,'Nomad Letter 2004');
});

test('bullets become a real list, including hanging-indent continuation lines',()=>{
  const items=column(['Some intro prose that sets up the list below it, in full.','',
    '• First point that is long enough to wrap onto a second line of text',{text:'which hangs under the text rather than the bullet.',x:LEFT+INDENT},
    '• Second point is short.','• Third point also wraps across lines and',{text:'finishes here.',x:LEFT+INDENT},'','Closing prose after the list ends here.']);
  const html=layoutToHTML([page(items)]);
  assert.deepEqual(texts(html,'li'),['First point that is long enough to wrap onto a second line of text which hangs under the text rather than the bullet.','Second point is short.','Third point also wraps across lines and finishes here.']);
  assert.equal(body(html).querySelectorAll('ul').length,1);
  assert.deepEqual(texts(html),['Some intro prose that sets up the list below it, in full.','Closing prose after the list ends here.']);
});

test('isolated short unpunctuated lines that introduce prose become headings; captions and signatures do not',()=>{
  const prose=['This is a real paragraph of body text that runs on for a while and then','keeps going so that it clearly counts as substantial prose here.'];
  const items=column([...prose,'','The Secret Sauce','',...prose,'','February 25, 2023 Warren Buffett','Chairman of the Board']);
  const html=layoutToHTML([page(items)]);
  assert.deepEqual(texts(html,'h2'),['The Secret Sauce']);
  assert.deepEqual(texts(html),[prose.join(' '),prose.join(' '),'February 25, 2023 Warren Buffett Chairman of the Board']);
});

test('a whitespace-only item between words still yields a space, even with no measured gap',()=>{
  const items=[{str:'about',x:60,y:700,h:12,w:30},{str:' ',x:90,y:700,h:0,w:0},{str:'three quarters of a mile into the sky and then some more words.',x:90,y:700,h:12,w:360}];
  assert.deepEqual(texts(layoutToHTML([page(items)])),['about three quarters of a mile into the sky and then some more words.']);
});

test('a page-top caps letterhead is not glued to the previous page',()=>{
  const first=page(column(['Last paragraph on the first page ends with a full stop right here.']));
  const second=page(column(['BERKSHIRE HATHAWAY INC.','','To the shareholders of the company we report the following.']));
  const html=layoutToHTML([first,second]);
  assert.deepEqual(texts(html,'h2'),['BERKSHIRE HATHAWAY INC.']);
  assert.equal(texts(html).length,2);
});

test('a heading repeated across the document is a letterhead: it becomes a rule, not table-of-contents clutter',()=>{
  const letter=n=>page(column([{text:'Company Partners, Ltd.',h:20},`Letter number ${'abc'[n]} opens with real prose that runs for a good while.`,'and keeps going onto a second line of prose text.','','Then a closing paragraph of this letter follows here.']));
  const html=layoutToHTML([letter(0),letter(1),letter(2)]);
  assert.deepEqual(texts(html,'h2,h3'),[]);assert.equal(texts(html,'h1').length,3,'three repeats is a collection: each becomes a chapter');
  const twice=layoutToHTML([letter(0),letter(1)]);
  assert.equal(texts(twice,'h2').length,2,'two occurrences can still be real section titles');
});

test('a bold label repeated many times is boilerplate (letterhead, signature) and folds to a rule; a few repeats stay headings',()=>{
  const section=(label,n)=>column([...mixedBold(label),'',`Real prose number ${n} that runs for long enough to look like a paragraph.`,'and a second line of prose to follow it up properly.'],{y0:700});
  const mixedBold=label=>[{text:label}];
  const boldPage=(label,n)=>page(section(label,n).map((i,k)=>k===0?{...i,bold:true}:i));
  const many=layoutToHTML([0,1,2,3,4].map(n=>boldPage('Partnership Letter',n)));
  assert.deepEqual(texts(many,'h2,h3'),[]);assert.equal(texts(many,'h1').length,5);
  const few=layoutToHTML([0,1,2,3].map(n=>boldPage('Legal footnotes',n)));
  assert.equal(texts(few,'h2').length,4);
});

test('captions such as “Source: …” are not promoted to headings',()=>{
  const prose=['This is a real paragraph of body text that runs on for a while and then','keeps going so that it clearly counts as substantial prose here.'];
  const html=layoutToHTML([page(column([...prose,'','Source: Marathon Asset Management','',...prose]))]);
  assert.deepEqual(texts(html,'h2,h3'),[]);assert.equal(texts(html).length,3);
});

test('untitled PDFs with an opaque filename get the host in the title so the library entry is identifiable',()=>{
  const a=layoutToArticle([page(column(['Plain prose with no heading at all on this single page of text.','continued here on the second line of text.']))],{url:'https://www.berkshirehathaway.com/letters/2022ltr.pdf',info:{Title:'printmgr file'}});
  assert.equal(a.title,'2022ltr (berkshirehathaway.com)');
});

test('a metadata title that stops mid-phrase is ignored in favour of the filename',()=>{
  const a=layoutToArticle([page(column(['Plain prose with no heading at all on this single page of text.','continued here on the second line of text.']))],{url:'https://example.com/docs/Nomad-Letters.pdf',info:{Title:'The full collection of the'}});
  assert.equal(a.title,'Nomad Letters');
});

// ---- inline emphasis ----
const styled=(str,x,y,style={},h=BODY)=>({str,x,y,h,w:str.length*h*0.5,...style});
// One line made of consecutive styled pieces ("pieces" already carry their own spaces).
function mixedLine(pieces,y,x0=LEFT){let x=x0;return pieces.map(([str,style])=>{const it=styled(str,x,y,style);x+=it.w;return it;});}

test('bold and italic runs inside a paragraph become strong and em, with spacing intact',()=>{
  const items=mixedLine([['We prefer ',{}],['patient',{italic:true}],[' owners and ',{}],['never',{bold:true}],[' leverage at all.',{}]],700);
  const html=layoutToHTML([page(items)]);
  assert.equal(html,'<p>We prefer <em>patient</em> owners and <strong>never</strong> leverage at all.</p>');
});

test('an emphasised phrase that wraps across lines stays one run',()=>{
  const lead=mixedLine([['Years of experience in this field have taught us one simple rule above all the others: ',{}]],714);
  const items=[...lead,...mixedLine([['never lose money, and',{italic:true}]],700),...mixedLine([['never forget rule one.',{italic:true}]],686)];
  assert.equal(layoutToHTML([page(items)]),'<p>Years of experience in this field have taught us one simple rule above all the others: <em>never lose money, and never forget rule one.</em></p>');
});

test('hyphenation repair keeps the style of the surrounding words',()=>{
  const items=[...mixedLine([['an ',{}],['over-',{bold:true}]],700),...mixedLine([['diversified',{bold:true}],[' portfolio.',{}]],686)];
  assert.equal(layoutToHTML([page(items)]),'<p>an <strong>overdiversified</strong> portfolio.</p>');
});

test('bold and italic together nest; punctuation and spaces stay outside the tags',()=>{
  const items=mixedLine([['See ',{}],['both ',{bold:true,italic:true}],['here.',{}]],700);
  assert.equal(layoutToHTML([page(items)]),'<p>See <strong><em>both</em></strong> here.</p>');
});

test('when nearly the whole document is bold (or italic) that style is the default, not emphasis',()=>{
  const items=column(['Everything in this document is set in a heavy face throughout the text.','and it continues like that on the second line of prose.']).map(i=>({...i,bold:true}));
  assert.doesNotMatch(layoutToHTML([page(items)]),/<strong>/);
});

test('a short all-bold line standing alone before prose becomes a heading even with a full stop',()=>{
  const bold=column(['Why patience pays.']).map(i=>({...i,bold:true}));
  const prose=column(['Prose follows.','','Another paragraph of ordinary prose text sits here for body weight.','','More prose in a third paragraph so bold stays a small fraction.','','And a fourth paragraph with more ordinary text to keep the ratio low.'],{y0:672});
  const html=layoutToHTML([page([...bold,...prose])]);
  assert.deepEqual(texts(html,'h2'),['Why patience pays.']);
});

// Real PDF with standard fonts: bold and oblique come from the font names pdf.js reports.
function buildStyledPDF(){
  const stream='BT 14 TL 60 700 Td /F1 12 Tf (We prefer ) Tj /F3 12 Tf (patient) Tj /F1 12 Tf ( owners and ) Tj /F2 12 Tf (never) Tj /F1 12 Tf ( leverage, as a rule.) Tj T* ET';
  const objs=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R /F2 6 0 R /F3 7 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique >>'];
  let out='%PDF-1.4\n';const offsets=[];objs.forEach((o,i)=>{offsets.push(out.length);out+=`${i+1} 0 obj\n${o}\nendobj\n`;});
  const xref=out.length;out+=`xref\n0 ${objs.length+1}\n0000000000 65535 f \n${offsets.map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Size ${objs.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(out);
}
test('pdfToArticle reads bold and italic from the real fonts in a PDF',async()=>{
  const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const article=await pdfToArticle(buildStyledPDF(),'https://example.com/styled.pdf',{pdfjs});
  assert.match(article.html,/We prefer <em>patient<\/em> owners and <strong>never<\/strong> leverage, as a rule\./);
});

test('a local file has no host: it keeps its own name as the title, is labelled as a local file, and still builds an EPUB',async()=>{
  const pages=[page(column(['Plain prose with no heading at all on this single page of text.','continued here on the second line of text.']))];
  const a=layoutToArticle(pages,{url:'file:///Berkshire%20Letter%202022.pdf',info:{}});
  assert.equal(a.title,'Berkshire Letter 2022');assert.equal(a.site,'Local file');
  const short=layoutToArticle(pages,{url:'file:///2022ltr.pdf',info:{}});
  assert.equal(short.title,'2022ltr');
  const epub=await globalThis.Pagebound.makeEPUB([a],{profile:'standard'});
  const zip=await JSZip.loadAsync(epub.bytes);
  const chapter=await zip.file('OEBPS/article-1.xhtml').async('string');
  assert.match(chapter,/Local file/);assert.doesNotMatch(chapter,/file:/,'EPUB forbids file: URLs');
});

test('body size is judged per page: a letter set in larger type than the rest is not mistaken for headings',()=>{
  const big=(text,y)=>({str:text,x:LEFT,y,h:14,w:text.length*7});
  // Enough prose for the page to count as a text page (a few hundred characters), set at 14pt.
  const bigLines=Array.from({length:9},(_,k)=>big(`Line ${k} of the first letter, typeset larger than every later one in this book, runs on.`,700-k*17));
  bigLines.splice(4,0,big('',616));
  const bigPage=page(bigLines);
  const smallPages=[0,1,2].map(n=>page(column([`Later letter number ${n} is set in ordinary twelve point type for reading.`,'and it fills several lines of prose just like every other page does.','','Another paragraph of the same ordinary size follows after a gap.'])));
  const html=layoutToHTML([bigPage,...smallPages]);
  assert.deepEqual(texts(html,'h2,h3,h4'),[]);
});
test('a sparse, table-heavy first page does not set the body size: its small caption is not a heading or a title',()=>{
  const caption=(text,y)=>({str:text,x:LEFT,y,h:10,w:text.length*5});
  const notes=Array.from({length:5},(_,k)=>caption(`Note ${k}: data are for calendar years with the exceptions listed here in the notes.`,560-k*12));
  const first=page([caption('Performance versus the index',700),...notes,line('1965',650),line('49.5',650,{x:360}),line('10.0',650,{x:470}),line('1966',636),line('(3.4)',636,{x:360}),line('(11.7)',636,{x:470})]);
  const prose=n=>page(column([`Prose page ${n} begins with ordinary body text that is long enough to look like a letter.`,'and it goes on for a few lines so that the page clearly counts as a page of text.','','A second paragraph keeps the page full of the same twelve point type as ever.','','And a third paragraph, again in the ordinary size, rounds the page out nicely here.','','A fourth paragraph with a little more text, because pages of prose are usually longer.']));
  const a=layoutToArticle([first,prose(1),prose(2)],{url:'https://example.com/2022ltr.pdf',info:{}});
  assert.equal(a.title,'2022ltr (example.com)');
});
test('the signer of a collection is its author when the PDF names none',()=>{
  const sign=(year)=>page(column(['To our shareholders:','',`In ${year} we worked hard and ${year} showed it, with steady progress in every part of the business.`,'We will keep at it in the coming year with the very same patient approach.','','Jane Q. Founder','Chief Executive Officer']));
  const a=layoutToArticle([sign(2001),sign(2002),sign(2003)],{url:'https://example.com/letters.pdf',info:{}});
  assert.equal(a.author,'Jane Q. Founder');
  const b=layoutToArticle([sign(2001),sign(2002),sign(2003)],{url:'https://example.com/letters.pdf',info:{Author:'Someone Else'}});
  assert.equal(b.author,'Someone Else');
});

// ---- letter collections become chapters ----
const letterPage=(salutation,year,n)=>page(column([salutation,'',`In ${year} we kept our focus on customers, and ${year} was a year of steady work for the whole team.`,'We expect to keep doing the same thing in the years ahead, one careful step at a time.','',`A closing paragraph for the letter of ${year}, long enough to read like prose, number ${n}.`]));
test('a collection of letters that each open with a salutation is split into chapters titled by year',()=>{
  const pages=[1997,1998,1999].map((y,n)=>letterPage('To our shareholders:',y,n));
  const html=layoutToHTML(pages);
  assert.deepEqual(texts(html,'h1'),['1997 Letter','1998 Letter','1999 Letter']);
  assert.equal(body(html).querySelectorAll('p').length,3*3);
});
test('a single letter is never split, however it opens',()=>{
  const html=layoutToHTML([letterPage('To our shareholders:',2024,0),letterPage('Dear friends,',2024,1)]);
  assert.deepEqual(texts(html,'h1'),[]);
});
test('a repeated letterhead also marks chapter boundaries',()=>{
  const lh=(y,n)=>page(column([{text:'Partners Letterhead Ltd.',h:20},`Report for ${y}: in ${y} the partnership stayed patient and acted rarely, which suits it.`,'and we expect to carry on exactly like that for many more years.','',`Second paragraph of the ${y} report, written to be long enough to count as prose.`]));
  const html=layoutToHTML([lh(2002,0),lh(2003,1),lh(2004,2)]);
  assert.deepEqual(texts(html,'h1'),['2002 Letter','2003 Letter','2004 Letter']);
});
test('chapter titles that cannot be told apart fall back to numbering instead of duplicating',()=>{
  const pages=[0,1,2].map(n=>letterPage('To our shareholders:',2005,n));
  assert.deepEqual(texts(layoutToHTML(pages),'h1'),['2005 Letter','2005 Letter (2)','2005 Letter (3)']);
});
test('chapter headings are kept out of the section-heading levels and out of the book title',()=>{
  const sec=page(column(['To our shareholders:','',{text:'A Section Heading',h:15},'Body prose of the first letter in 1999 runs on for a good while here.','and keeps going for a second line of prose, to count as a paragraph.']));
  const pages=[sec,letterPage('To our shareholders:',2000,1),letterPage('To our shareholders:',2001,2)];
  const a=layoutToArticle(pages,{url:'https://example.com/letters_1999_2001.pdf',info:{}});
  assert.equal(a.title,'Letters 1999–2001');assert.equal(a.extraction.chapters,true);assert.equal(a.extraction.chapterCount,3);
  assert.match(a.html,/<h1>1999 Letter<\/h1>/);assert.match(a.html,/<h2>A Section Heading<\/h2>/);
});

test('a new letter is not glued onto the previous letter\'s unpunctuated signature across a page break',()=>{
  const first=page(column(['Closing prose of the first letter ends with a proper sentence here.','','Jeffrey P. Bezos']));
  const second=page(column(['To our shareholders:','','Opening prose of the second letter begins here with a full sentence.']));
  const html=layoutToHTML([first,second]);
  assert.deepEqual(texts(html),['Closing prose of the first letter ends with a proper sentence here.','Jeffrey P. Bezos','To our shareholders:','Opening prose of the second letter begins here with a full sentence.']);
});
test('a genuine mid-sentence page break still rejoins even when the next line is capitalised after a long line',()=>{
  const first=page(column(['This paragraph is long enough and breaks across pages in the middle of a phrase about the','United States']));
  const second=page(column(['Congress and its many committees.']));
  assert.equal(texts(layoutToHTML([first,second])).length,1);
});

test('letters are in chronological order, so a letter that quotes an earlier year is still dated correctly',()=>{
  const quoting=page(column(['To our shareholders:','',"As I wrote in the 1999 letter and again in the 1999 letter, 1999 mattered, but in 2001 we kept going.",'We did the work in 2001 and 2001 was a good year for the long-term plan.']));
  const pages=[letterPage('To our shareholders:',1999,0),letterPage('To our shareholders:',2000,1),quoting,letterPage('To our shareholders:',2002,3)];
  assert.deepEqual(texts(layoutToHTML(pages),'h1'),['1999 Letter','2000 Letter','2001 Letter','2002 Letter']);
});
test('a letter with no usable year is numbered rather than guessed',()=>{
  const plain=n=>page(column(['To our shareholders:','',`Opening prose number ${n} with no dates at all in it, just words about the business here.`,'And a second line of undated prose to make the paragraph a proper one.']));
  const pages=[letterPage('To our shareholders:',1999,0),plain(1),letterPage('To our shareholders:',2005,2)];
  assert.deepEqual(texts(layoutToHTML(pages),'h1'),['1999 Letter','Letter 2','2005 Letter']);
});

test('a letter with no salutation is still found: a repeated standalone signature ends each letter',()=>{
  const sign=(year,opening)=>page(column([opening,'',`In ${year} we worked hard and ${year} showed it, with steady progress in every part of the business.`,'We will keep at it in the coming year with the very same patient approach.','','Jane Q. Founder','Chief Executive Officer']));
  const pages=[sign(2001,'To our shareholders:'),sign(2002,'Opening line of a letter that has no salutation at all, just prose.'),sign(2003,'To our shareholders:')];
  const html=layoutToHTML(pages);
  assert.deepEqual(texts(html,'h1'),['2001 Letter','2002 Letter','2003 Letter']);
});
test('unlabelled letters between two dated neighbours take the only year that fits',()=>{
  const plain=n=>page(column(['To our shareholders:','',`Opening prose number ${n} with no dates at all in it, just words about the business here.`,'And a second line of undated prose to make the paragraph a proper one.']));
  const pages=[letterPage('To our shareholders:',1999,0),plain(1),letterPage('To our shareholders:',2001,2)];
  assert.deepEqual(texts(layoutToHTML(pages),'h1'),['1999 Letter','2000 Letter','2001 Letter']);
});

test('a stray heading between a signature and the next salutation does not become a chapter of its own',()=>{
  const sign=(year)=>page(column(['To our shareholders:','',`In ${year} we worked hard and ${year} showed it, with steady progress in every part of the business.`,'We will keep at it in the coming year with the very same patient approach.','','Jane Q. Founder','Chief Executive Officer','',{text:'Next Year Starts Here',h:16},'']));
  const open=year=>page(column(['To our shareholders:','',`In ${year} we worked hard and ${year} showed it, with steady progress in every part of the business.`]));
  const pages=[sign(2001),sign(2002),sign(2003),open(2004)];
  assert.deepEqual(texts(layoutToHTML(pages),'h1'),['2001 Letter','2002 Letter','2003 Letter','2004 Letter']);
});

test('a short company line under the signature ("Amazon.com, Inc.") belongs to the old letter, not the next',()=>{
  const sign=(year,first)=>page(column([first,'',`In ${year} we worked hard and ${year} showed it, with steady progress in every part of the business.`,'We will keep at it in the coming year with the very same patient approach.','','Jane Q. Founder','Chief Executive Officer','Widget Co., Inc.']));
  const html=layoutToHTML([sign(2001,'To our shareholders:'),sign(2002,'Opening line of a letter with no salutation, written as plain prose today.'),sign(2003,'To our shareholders:')]);
  assert.deepEqual(texts(html,'h1'),['2001 Letter','2002 Letter','2003 Letter']);
  const chapters=[...body(html).children].reduce((a,n)=>{if(n.tagName==='H1')a.push([]);else a.at(-1)?.push(n.textContent);return a;},[]);
  assert.equal(chapters[1][0].startsWith('Opening line'),true,'the unsalutated letter starts with its own first line, not the previous letter\'s company line');
  assert.match(chapters[0].at(-1),/Widget Co\., Inc\.$/,'the company line stays at the end of the letter it belongs to');
});
test('consecutive letters that all mention the same year are spread over the years that fit exactly',()=>{
  const mk=(year,n)=>letterPage('To our shareholders:',year,n);
  const pages=[mk(2017,0),mk(2018,1),mk(2018,2),mk(2020,3)];
  assert.deepEqual(texts(layoutToHTML(pages),'h1'),['2017 Letter','2018 Letter','2019 Letter','2020 Letter']);
});

test('reports with a masthead ("Interim Letter", "Annual Letter") become chapters titled by type and period',()=>{
  const report=(kind,dateText,n)=>page([
    ...column([{text:'Partners Ltd Letterhead',h:20},'',kind,''],{y0:740}),
    line(dateText,640),line('+12.0',640,{x:360}),line('+5.0',640,{x:470}),
    ...column([`Prose paragraph number ${n} of this report, long enough to count as real text for sure.`,'and it carries on for a second line of ordinary prose in the same report.','','And a final paragraph for this report so that it has some body to it.'],{y0:600}),
  ]);
  const html=layoutToHTML([report('Interim Letter','To June 30th, 2002',1),report('Annual Letter','To December 31st, 2002',2),report('Interim Letter.','To June 30th, 2003',3)]);
  assert.deepEqual(texts(html,'h1'),['Interim Letter, June 2002','Annual Letter, December 2002','Interim Letter, June 2003']);
  assert.doesNotMatch(body(html).textContent.replace(/Interim Letter, June 2002|Annual Letter, December 2002|Interim Letter, June 2003/g,''),/Interim Letter|Annual Letter/,'the masthead line is replaced by the chapter title, not repeated');
});

test('a masthead that merged into the letterhead lines above it is still found',()=>{
  const report=(kind,dateText,n)=>page([
    ...column([{text:'Sleep, Zakaria and Company, Ltd.',h:20},{text:'Nomad Investment Partnership',h:20},{text:kind,h:20},''],{y0:740}),
    line(dateText,610),line('+12.0',610,{x:360}),line('+5.0',610,{x:470}),
    ...column([`Prose paragraph number ${n} of this report, long enough to count as real text for sure.`,'and it carries on for a second line of ordinary prose in the same report.','','And a final paragraph for this report so that it has some body to it.'],{y0:570}),
  ]);
  const html=layoutToHTML([report('Interim Letter','To June 30th, 2005',1),report('Annual Letter','To December 31st, 2005',2),report('Interim Letter','To June 30th, 2006',3)]);
  assert.deepEqual(texts(html,'h1'),['Interim Letter, June 2005','Annual Letter, December 2005','Interim Letter, June 2006']);
  assert.doesNotMatch(body(html).textContent,/Sleep, Zakaria/,'the merged letterhead is dropped with the masthead');
});

test('a body-sized letterhead plus masthead that joined into one short paragraph is found; a sentence about "the annual report" is not',()=>{
  const report=(kind,dateText,n)=>page([
    ...column(['Nomad Investment Partnership',kind,''],{y0:700}),
    line(dateText,650),line('+12.0',650,{x:360}),line('+5.0',650,{x:470}),
    ...column([`Prose paragraph number ${n} of this report, long enough to count as real text for sure.`,'and it carries on for a second line, which mentions the annual report as a document.','','And a final paragraph for this report so that it has some body to it.'],{y0:600}),
  ]);
  const html=layoutToHTML([report('Interim Letter','To June 30th, 2005',1),report('Annual Letter','To December 31st, 2005',2),report('Interim Letter','To June 30th, 2006',3)]);
  assert.deepEqual(texts(html,'h1'),['Interim Letter, June 2005','Annual Letter, December 2005','Interim Letter, June 2006']);
});

test('a masthead may follow a short unfolded letterhead line, but not body text, on its page',()=>{
  const report=(kind,dateText,n,head)=>page([
    ...column([head,kind,''],{y0:700}),
    line(dateText,650),line('+12.0',650,{x:360}),line('+5.0',650,{x:470}),
    ...column([`Prose paragraph number ${n} of this report, long enough to count as real text for sure.`,'and it carries on for a second line of ordinary prose in this report.','','And a final paragraph for this report so that it has some body to it.'],{y0:600}),
  ]);
  const midPage=page(column(['A paragraph of real prose that fills part of this page with ordinary words here.','and carries on for a second line in the usual way, as paragraphs do.','','Our view of the Annual Report','','Another paragraph follows the heading with plenty of ordinary prose to read here.']));
  const html=layoutToHTML([report('Interim Letter','To June 30th, 2005',1,'Nomad Investment Partnership.'),midPage,report('Annual Letter','To December 31st, 2005',2,'Nomad Investment Partnership.'),report('Interim Letter','To June 30th, 2006',3,'Nomad Investment Partnership.')]);
  assert.deepEqual(texts(html,'h1'),['Interim Letter, June 2005','Annual Letter, December 2005','Interim Letter, June 2006']);
});

test('an untitled letter with a company letterhead and a clear year is titled from them, not from an opaque filename',()=>{
  const p=page(column([{text:'ACME HOLDINGS INC.',h:10},'','To the Shareholders of Acme Holdings Inc.:','',"Acme had a good year in 2021. In 2021 we earned more, and 2021 was better than 2020 for our owners.",'We expect to do well again, steadily, over many years to come, as we always have done.']));
  const a=layoutToArticle([p],{url:'https://example.com/2021ltr.pdf',info:{}});
  assert.equal(a.title,'Acme Holdings Inc. 2021 Letter');
  assert.doesNotMatch(a.html,/ACME HOLDINGS INC\./,'the letterhead that supplied the title is not repeated as a heading');
  const named=layoutToArticle([p],{url:'https://example.com/2021ltr.pdf',info:{Title:'Chairman’s Letter'}});
  assert.equal(named.title,'Chairman’s Letter');
});

test('a short all-italic line standing alone before text is a subheading; italic quotations and sentences are not',()=>{
  const italic=lines=>lines.map(i=>({...i,italic:true}));
  const prose=column(['Prose follows here and it is long enough to be a real paragraph for sure.','and it runs on for a second line of ordinary roman text as well.','','Another paragraph of ordinary prose sits here for body weight, also long enough.','','More prose in a third paragraph so italic stays a small fraction of the whole.','','And a fourth paragraph with more ordinary text to keep the ratio of italics low.'],{y0:640});
  const withHead=layoutToHTML([page([...italic(column(['A Recap of 1999'],{y0:700})),...prose])]);
  assert.deepEqual(texts(withHead,'h2'),['A Recap of 1999']);
  const quote=layoutToHTML([page([...italic(column(['Be fearful when others are greedy.'],{y0:700})),...prose])]);
  assert.deepEqual(texts(quote,'h2'),[],'a full sentence ending in a full stop is a quotation, not a heading');
});

// ---- multi-column pages ----
const LCOL=60,RCOL=330,COLW=240;
// Fills a column with ~40-character lines; paragraph breaks are blank lines ('').
function colLines(x,texts,y0=700){const out=[];let y=y0;for(const t of texts){if(t===''){y-=PITCH;continue;}out.push({str:t,x,y,h:BODY,w:Math.min(COLW,t.length*6)});y-=PITCH;}return out;}
const filler=(tag,n)=>Array.from({length:n},(_,k)=>`${tag} line ${k} carries ordinary words of newspaper prose`);
const L1=['The left column opens with a first paragraph that','runs for several lines of ordinary newspaper text','and ends with a full stop right here at the end.','','A second paragraph in the left column begins here','and carries on for a couple of lines of prose, and',...filler('Left',9),'then the left column finishes in the middle of a'];
const R1=['sentence that continues at the top of the right','column without any indent at all, and ends here.','','The right column then starts a brand new paragraph','of its own, with several lines of ordinary prose to',...filler('Right',9),'and finishes properly with a full stop at the end.'];
test('two text columns are read left column first, then right, not row by row',()=>{
  const html=layoutToHTML([page([...colLines(LCOL,L1),...colLines(RCOL,R1)])]);
  const ps=texts(html);
  assert.equal(ps.length,3);
  assert.match(ps[0],/^The left column opens.*right here at the end\.$/);
  assert.match(ps[1],/then the left column finishes in the middle of a sentence that continues at the top of the right column without any indent at all, and ends here\.$/,'a paragraph runs on from the foot of one column to the head of the next');
  assert.match(ps[2],/^The right column then starts/);
});
test('a full-width heading above two columns stays first, and a full-width line below them stays last',()=>{
  const heading={str:'A Headline That Spans The Whole Width Of The Page Here',x:LCOL,y:760,h:20,w:490};
  const footer={str:'Full width closing remark that runs under both columns of text.',x:LCOL,y:400,h:BODY,w:480};
  const html=layoutToHTML([page([heading,...colLines(LCOL,L1,700),...colLines(RCOL,R1,700),footer])]);
  const order=[...body(html).children].map(n=>n.textContent.slice(0,22));
  assert.match(order[0],/A Headline/);assert.match(order.at(-1),/Full width closing/);
});
test('a numeric table with a wide gap is not mistaken for two columns',()=>{
  const rows=Array.from({length:14},(_,k)=>[{str:`Quarterly item ${k}`,x:LCOL,y:700-k*PITCH,h:BODY,w:96},{str:`${10+k}.5`,x:330,y:700-k*PITCH,h:BODY,w:24},{str:`${20+k}.1`,x:430,y:700-k*PITCH,h:BODY,w:24},{str:`${30+k}.9`,x:520,y:700-k*PITCH,h:BODY,w:24}]).flat();
  const html=layoutToHTML([page(rows)]);
  const first=[...body(html).querySelectorAll('tr')][0];
  assert.equal(body(html).querySelectorAll('tr').length,14);assert.deepEqual([...first.children].map(c=>c.textContent),['Quarterly item 0','10.5','20.1','30.9']);
});
test('side-by-side tables below two text columns follow their own column',()=>{
  const lt=Array.from({length:3},(_,k)=>[{str:`Year ${1990+k}`,x:LCOL,y:420-k*PITCH,h:BODY,w:60},{str:`${5+k}.0`,x:240,y:420-k*PITCH,h:BODY,w:24}]).flat();
  const rt=Array.from({length:3},(_,k)=>[{str:`Item ${k}`,x:RCOL,y:420-k*PITCH,h:BODY,w:48},{str:`${9+k}.0`,x:510,y:420-k*PITCH,h:BODY,w:24}]).flat();
  const html=layoutToHTML([page([...colLines(LCOL,L1),...colLines(RCOL,R1),...lt,...rt])]);
  const kids=[...body(html).children].map(n=>n.tagName+':'+n.textContent.slice(0,14));
  const iL=kids.findIndex(k=>k.startsWith('TABLE:Year')),iR=kids.findIndex(k=>k.startsWith('TABLE:Item')),iRP=kids.findIndex(k=>k.startsWith('P:The right'));
  assert.ok(iL>-1&&iR>-1&&iL<iRP&&iRP<iR,`left table before right text before right table, got ${kids.join(' | ')}`);
});

// ---- OCR (scanned pages) ----
test('OCR words become layout items: baseline shared per line, y flipped to PDF space, noise dropped',()=>{
  const W=(text,conf,x0,y0,x1,y1,line)=>({text,conf,x0,y0,x1,y1,line});
  const words=[
    W('proach',96,209,200,300,225,0),W('to',96,320,203,350,225,0),W('security',95,365,200,470,230,0),
    W('\\',91,900,200,915,225,0),W('7',77,930,200,940,225,0),W('A',74,960,200,975,225,0),W('fle',29,990,200,1030,225,0),W('ZA',73,1050,200,1080,225,0),W('ill',62,1100,200,1110,225,0),
    W('0000000000000',88,500,262,700,285,1),W('~~~~~~',91,720,262,800,285,1),W('ooooo',80,810,262,850,285,1),
    W('Many',90,209,260,290,285,1),W('of',96,300,260,325,285,1),W('1951,',96,340,260,420,290,1),W('—',88,430,272,460,276,1),
  ];
  const items=ocrWordsToItems(words,{width:1700,height:2200});
  assert.deepEqual(items.map(i=>i.str),['proach','to','security','Many','of','1951,','—']);
  const lineY=items.slice(0,3).map(i=>i.y);assert.equal(new Set(lineY).size,1,'words of one OCR line share a baseline');
  assert.ok(items[0].y>items[3].y,'the first line is higher on the page, so its y (PDF space, upward) is larger');
  assert.ok(items.every(i=>i.h>10&&i.w>0));
});
test('a scanned page is recognised only when it has no text layer, and the result carries an OCR warning',async()=>{
  const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const bytes=buildPDF([],{title:''});
  const calls=[];
  const ocr=async(page,n)=>{calls.push(n);const rows=['This scanned page was read by character recognition and it','has several full lines of ordinary prose so that it counts as text.','','And a second paragraph follows the first one on the same scanned page.'];
    return rows.map((str,k)=>({str,x:60,y:700-k*14,h:12,w:str.length*6}));};
  const a=await pdfToArticle(bytes,'file:///The%20Superinvestors%20of%20Graham%20and%20Doddsville%20by%20Warren%20Buffett.pdf',{pdfjs,ocr});
  assert.deepEqual(calls,[1]);
  assert.match(a.html,/This scanned page was read by character recognition/);
  assert.equal(a.extraction.ocr,true);assert.equal(a.extraction.ocrPages,1);
  assert.ok(a.warnings.some(w=>/text recognition|OCR/i.test(w)&&/1 of 1/.test(w)));
  assert.equal(a.title,'The Superinvestors of Graham and Doddsville');assert.equal(a.author,'Test Author','the PDF\'s own metadata outranks the file name');
});
test('without an OCR engine a scanned PDF still fails with a clear reason',async()=>{
  const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
  await assert.rejects(pdfToArticle(buildPDF([]),'https://example.com/scan.pdf',{pdfjs,ocr:false}),{code:'NO_TEXT'});
});
test('a mixed PDF recognises only its image pages and leaves real text alone',async()=>{
  const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const bytes=buildTwoPagePDF();const calls=[];
  const a=await pdfToArticle(bytes,'https://example.com/mixed.pdf',{pdfjs,ocr:async(page,n)=>{calls.push(n);return ['Recognised words from the scanned second page of the document are here.','and they continue for a second line of recognised prose as well.'].map((str,k)=>({str,x:60,y:700-k*14,h:12,w:str.length*6}));}});
  assert.deepEqual(calls,[2]);assert.match(a.html,/real text layer on page one/);assert.match(a.html,/Recognised words from the scanned second page/);
  assert.equal(a.extraction.ocrPages,1);
});
test('"Title by Author" file names supply both when the file carries neither',()=>{
  const a=layoutToArticle([page(column(['Plain prose with no heading at all on this single page of text.','continued here on the second line of text.']))],{url:'file:///Margin%20of%20Safety%20by%20Seth%20Klarman.pdf',info:{}});
  assert.equal(a.title,'Margin of Safety');assert.equal(a.author,'Seth Klarman');
  const kept=layoutToArticle([page(column(['Plain prose with no heading at all on this single page of text.','continued here on the second line of text.']))],{url:'file:///Margin%20of%20Safety%20by%20Seth%20Klarman.pdf',info:{Author:'Someone'}});
  assert.equal(kept.author,'Someone');
});

test('lines that wrap around a drop cap are indented but are not new paragraphs',()=>{
  const at=(x,text,y)=>({str:text,x,y,h:BODY,w:text.length*6});
  const full=(x,text,y)=>({str:text,x,y,h:BODY,w:430-x+60});// justified: every line runs to the same right edge
  const items=[full(110,'s the Graham and Dodd look for values with a significant margin',700),full(110,'of safety relative to prices approach to security analysis out of',686),full(110,'date? Many of the professors who write textbooks today say yes.',672),
    full(60,'They argue that the stock market is efficient and that prices reflect',658),at(60,'everything that is known about a company.',644),
    full(84,'Well, maybe. But I want to present to you a group of investors who',616),at(60,'have, year in and year out, beaten the index by a wide margin.',602)];
  const ps=texts(layoutToHTML([page(items)]));
  assert.equal(ps.length,2);assert.match(ps[0],/^s the Graham.*everything that is known about a company\.$/);assert.match(ps[1],/^Well, maybe/);
});

test('a scanned article is titled from its file name; OCR fragments of that title and the byline are not repeated in the text',async()=>{
  const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const ocr=async()=>[['The Superinvestors',20,740],['of Graham-and-Doddsville',20,706],['By Warren E. Buffett',12,672],
    ['Is the Graham and Dodd look for values with a significant margin of safety relative to prices',12,630],['a sound approach to security analysis, or is it quite out of date these days?',12,616],
    ['Well, maybe. But I want to present to you a group of investors who have beaten the index.',12,586]].map(([str,h,y])=>({str,x:60,y,h,w:Math.min(480,str.length*(h/2))}));
  const a=await pdfToArticle(buildPDF([]),'file:///The%20Superinvestors%20of%20Graham%20and%20Doddsville%20by%20Warren%20Buffett.pdf',{pdfjs,ocr});
  assert.equal(a.title,'The Superinvestors of Graham and Doddsville');
  assert.doesNotMatch(a.html,/Superinvestors<\/h|of Graham-and-Doddsville<|By Warren E\. Buffett/);
  assert.match(a.html,/Is the Graham and Dodd look for values/);
});

const OW=(text,conf,x0,y0,x1,y1,line)=>({text,conf,x0,y0,x1,y1,line});
test('OCR line heights are smoothed: descenders do not turn ordinary lines into headings, real larger type survives',()=>{
  const words=[];
  for(let k=0;k<8;k+=1){const hgt=k%2?31:38;words.push(OW('ordinary',95,100,200+k*50,260,200+k*50+hgt,k),OW('prose',95,280,200+k*50,380,200+k*50+hgt,k),OW('words',95,400,200+k*50,500,200+k*50+hgt,k));}
  words.push(OW('Headline',95,100,700,420,790,9),OW('Text',95,440,700,560,790,9));
  const items=ocrWordsToItems(words,{width:1000,height:1000});
  const body=items.filter(i=>i.y>550).map(i=>i.h);
  assert.equal(new Set(body).size,1,'all body lines share one height');
  assert.ok(items.find(i=>i.str==='Headline').h>1.8*body[0],'a genuinely larger line keeps its size');
});
test('a drop cap is joined to the first word of the line it opens',()=>{
  const words=[OW('I',90,155,198,193,280,1),OW('s',95,209,204,219,219,0),OW('the',96,233,197,272,219,0),OW('Graham',96,290,197,380,219,0),
    OW('significant',96,209,227,336,256,1),OW('margin',96,350,227,440,256,1),OW('of',96,455,227,480,256,1),OW('safety',96,495,227,580,256,1),
    OW('proach',96,155,260,260,290,2),OW('to',96,275,260,300,290,2),OW('security',96,315,260,420,290,2)];
  const items=ocrWordsToItems(words,{width:1000,height:1000});
  const first=items.filter(i=>Math.abs(i.y-(1000-219))<3).sort((a,b)=>a.x-b.x).map(i=>i.str).join(' ');
  assert.equal(first,'Is the Graham');
  assert.equal(items.some(i=>i.str==='I'),false);
});
test('real mid-confidence words are kept; low-confidence capitals and fragments are not',()=>{
  const items=ocrWordsToItems([OW('Poor’s',40,100,100,200,130,0),OW('prospects',42,220,100,360,130,0),OW('AGEN',0,400,100,470,130,0),OW('RESONK,',0,490,100,600,130,0),OW('HEL',6,620,100,680,130,0),OW('fle',29,700,100,750,130,0)],{width:1000,height:1000});
  assert.deepEqual(items.map(i=>i.str),['Poor’s','prospects']);
});
test('a lone stray token far from the rest of its line is dropped, so it cannot create a fake table cell',()=>{
  const items=ocrWordsToItems([OW('proach',96,100,100,220,130,0),OW('to',96,240,100,280,130,0),OW('security',96,300,100,420,130,0),OW('ap-',90,440,100,500,130,0),OW('7',92,1100,100,1115,130,0)],{width:1500,height:1000});
  assert.deepEqual(items.map(i=>i.str),['proach','to','security','ap-']);
  const num=ocrWordsToItems([OW('Standard',96,100,100,260,130,0),OW('rate',96,280,100,360,130,0),OW('7.0%',96,1100,100,1190,130,0)],{width:1500,height:1000});
  assert.deepEqual(num.map(i=>i.str),['Standard','rate','7.0%'],'a longer token (a real figure) stays');
});
test('columns are found even when word boxes are tall relative to a narrow gutter (OCR geometry)',()=>{
  const H=44,mk=(x,k,tag)=>({str:`${tag} column line ${k} carries ordinary newspaper prose words`,x,y:1800-k*60,h:H,w:790});
  const items=[...Array.from({length:16},(_,k)=>mk(100,k,'Left')),...Array.from({length:16},(_,k)=>mk(920,k,'Right'))];
  const ps=texts(layoutToHTML([{width:1700,height:2200,items}]));
  assert.ok(ps.length>=1);
  const joined=ps.join(' ');
  assert.ok(joined.indexOf('Left column line 15')<joined.indexOf('Right column line 0'),'the whole left column is read before the right');
});

test('a word that pokes a few pixels into the gutter does not break the columns apart',()=>{
  const H=44,mk=(x,k,tag,w=790)=>({str:`${tag} column line ${k} carries ordinary newspaper prose words`,x,y:1800-k*60,h:H,w});
  const left=Array.from({length:24},(_,k)=>mk(100,k,'Left',k===5||k===13?812:790));// two ragged lines run ~20px into the gutter
  const right=Array.from({length:24},(_,k)=>mk(920,k,'Right'));
  const html=layoutToHTML([{width:1700,height:2200,items:[...left,...right]}]);
  const joined=texts(html).join(' ');
  assert.ok(joined.indexOf('Left column line 23')<joined.indexOf('Right column line 0'),'whole left column, then whole right column');
  assert.ok(!/Left column line 1 carries ordinary newspaper prose words Right/.test(joined),'no row-by-row interleaving');
});
test('a drop cap joins the topmost line it sits beside even when that line has tall ascenders',()=>{
  const words=[OW('I',90,155,198,193,280,1),OW('s',95,209,204,219,219,0),OW('the',96,233,184,272,219,0),OW('Graham',96,290,180,380,219,0),
    OW('significant',96,209,227,336,256,1),OW('margin',96,350,227,440,256,1),OW('of',96,455,227,480,256,1)];
  const items=ocrWordsToItems(words,{width:1000,height:1000});
  const line0=items.filter(i=>Math.abs(i.y-(1000-219))<3).sort((a,b)=>a.x-b.x).map(i=>i.str).join(' ');
  assert.equal(line0,'Is the Graham');assert.ok(items.some(i=>i.str==='significant'));
});

test('wrapped display lines with slightly different sizes merge; a "heading" that long is really a paragraph',()=>{
  const big=(text,y,h)=>({str:text,x:60,y,h,w:text.length*h*0.5});
  const deck=['Superinvestor Warren E. Buffett, who got an A+ from Ben Graham at Columbia','in 1951, never stopped making the grade. He made his fortune using the','principles of Graham and Dodds Security Analysis. Here, in celebration of','the fiftieth anniversary of that classic text, he tracks the records of the','investors who stick to the value approach and have gotten rich going by','the book, year after year, in good markets and in bad ones, by far.'].map((t,k)=>big(t,700-k*34,k%2?19:20));
  const prose=column(['Prose follows here and it is long enough to be a real paragraph for sure.','and it runs on for a second line of ordinary roman text as well.','','Another paragraph of ordinary prose sits here for body weight, also long enough.','','More prose in a third paragraph so large type stays a small fraction of the page.'],{y0:440});
  const html=layoutToHTML([page([...deck,...prose])]);
  assert.deepEqual(texts(html,'h2,h3,h4'),[],'a 60-word block of display type is not a heading');
  assert.match(texts(html)[0],/^Superinvestor Warren E\. Buffett.*by far\.$/);
});
test('a table interrupted by a one-cell fragment (a dropped number) stays one table',()=>{
  const row=(label,a,b,y)=>[{str:label,x:60,y,h:BODY,w:label.length*6},{str:a,x:330,y,h:BODY,w:30},{str:b,x:470,y,h:BODY,w:30}];
  const items=[...row('1968',"6.0",'8.8',700),...row('1969','9.5','6.2',686),{str:'1970',x:60,y:672,h:BODY,w:24},...row('1971','20.7','20.4',658),...row('1972','11.0','15.5',644)];
  const html=layoutToHTML([page(items)]);
  assert.equal(body(html).querySelectorAll('table').length,1);assert.equal(body(html).querySelectorAll('tr').length,5);
  assert.deepEqual(texts(html),[],'the stray fragment is a row of the table, not a loose paragraph');
});
test('a caption between two tables is not swallowed into either',()=>{
  const row=(label,a,b,y)=>[{str:label,x:60,y,h:BODY,w:label.length*6},{str:a,x:330,y,h:BODY,w:30},{str:b,x:470,y,h:BODY,w:30}];
  const items=[...row('1968','6.0','8.8',700),...row('1969','9.5','6.2',686),{str:'Source: annual reports of the partnership for each of these years',x:60,y:668,h:BODY,w:360},...row('1971','20.7','20.4',650),...row('1972','11.0','15.5',636)];
  const html=layoutToHTML([page(items)]);
  assert.equal(body(html).querySelectorAll('table').length,2);assert.equal(texts(html).length,1);
});

test('a line of mostly digits is never a heading, however large its type',()=>{
  const prose=column(['Prose follows here and it is long enough to be a real paragraph for sure.','and it runs on for a second line of ordinary roman text as well.','','Another paragraph of ordinary prose sits here for body weight, also long enough.','','More prose in a third paragraph so that large type stays a small fraction of it.'],{y0:600});
  const html=layoutToHTML([page([{str:'1981 12.533 10.12.7 14.410.2 11.6',x:60,y:700,h:20,w:300},{str:'A Real Section Title',x:60,y:660,h:20,w:200},...prose])]);
  assert.deepEqual(texts(html,'h2,h3,h4'),['A Real Section Title']);
});
test('the scanned-document warning says tables are approximate',async()=>{
  const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const a=await pdfToArticle(buildPDF([]),'file:///scan.pdf',{pdfjs,ocr:async()=>['Recognised prose that is long enough to be a real paragraph of text here.','and a second line to make the paragraph proper and readable on its own.'].map((str,k)=>({str,x:60,y:700-k*14,h:12,w:str.length*6}))});
  assert.ok(a.warnings.some(w=>/tables/i.test(w)&&/OCR/.test(w)));
});

// ---- scanned tables become page crops ----
test('table blocks remember where they sit on the page',()=>{
  const rows=Array.from({length:4},(_,k)=>[{str:`Year ${1990+k}`,x:60,y:600-k*14,h:BODY,w:60},{str:'5.0',x:330,y:600-k*14,h:BODY,w:24},{str:'6.0',x:470,y:600-k*14,h:BODY,w:24}]).flat();
  const table=layoutToBlocks([page(rows)]).find(b=>b.type==='table');
  assert.equal(table.box.page,0);assert.ok(table.box.x0<=62&&table.box.x1>=490);assert.ok(table.box.top>600&&table.box.bottom<600-3*14);
});
test('a table whose rows disagree about their column count is unreliable',()=>{
  assert.equal(isReliableTable([['1990','5.0','6.0'],['1991','5.5','6.5'],['1992','6.1','7.0'],['1993','4.0','5.0']]),true);
  assert.equal(isReliableTable([['1856','1.5','6.8'],['1957','4.7'],['42.1','42.1','54.6'],['8.3'],['23.3','15.1','20.1']]),false);
  assert.equal(isReliableTable([['a','b'],['c','d']]),true);
});
test('on a scanned page an unreliable table is replaced by a crop of the page; a reliable one stays text',async()=>{
  const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const prose=['Prose above the tables is recognised text, long enough to count as a proper paragraph.','and it goes on for a second line of ordinary prose before the first table starts.'].map((str,k)=>({str,x:60,y:760-k*14,h:12,w:str.length*6}));
  const cell=(str,x,y)=>({str,x,y,h:12,w:str.length*6});
  const good=[0,1,2,3].flatMap(k=>[cell(`19${70+k}`,60,700-k*14),cell('5.0',330,700-k*14),cell('6.0',470,700-k*14)]);
  const ragged=[['1856','1.5','6.8'],['1957','4.7'],['42.1','42.1','54.6'],['8.3'],['23.3','15.1','20.1'],['9.9','8.8','7.7']].flatMap((r,k)=>r.map((c,j)=>cell(c,[60,330,470][j],500-k*14)));
  const snaps=[];
  const a=await pdfToArticle(buildPDF([]),'file:///scan.pdf',{pdfjs,ocr:async()=>[...prose,...good,...ragged],snapshot:async(n,box)=>{snaps.push([n,box]);return 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';}});
  assert.equal(snaps.length,1);assert.equal(snaps[0][0],1);assert.ok(snaps[0][1].top>500&&snaps[0][1].bottom<500-4*14,'the crop covers the whole table, fragment included');
  assert.equal((a.html.match(/<table/g)||[]).length,1,'the reliable table stays text');
  assert.match(a.html,/<img[^>]+src="data:image\/jpeg;base64,/);
  assert.match(a.html,/alt="[^"]*table[^"]*"/i);
});
test('a PDF with a real text layer never snapshots its tables',async()=>{
  const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
  let called=0;
  await pdfToArticle(buildPDF(['A normal text PDF page with enough words in it to be read directly.','and a second line of text as well, so no recognition is needed here at all.']),'https://example.com/n.pdf',{pdfjs,snapshot:async()=>{called+=1;return 'x';}});
  assert.equal(called,0);
});

test('a short line of figures, or one that starts lower-case mid-sentence, is never promoted to a heading',()=>{
  const prose=n=>column([`A real paragraph number ${n} of ordinary prose that is long enough to be worth reading properly.`,'and it runs on for a second full line of the same ordinary prose, to be clear.'],{y0:700-n*80});
  const lines=[...prose(0),
    {str:'22.8 38.4 51.2',x:60,y:600,h:12,w:90},
    ...column(['The paragraph after the figures is long enough to count as the next block of prose here.','and it too runs onto a second line, so that it clearly counts as a real paragraph.'],{y0:580}),
    {str:'simply imitating the coin-flipping call of some terribly',x:60,y:500,h:12,w:330},
    ...column(['persuasive personality. When he called heads, one hundred followers automatically called it','the same way, and so on down the line for the rest of the paragraph here in full.'],{y0:470})];
  const html=layoutToHTML([page(lines)]);
  assert.deepEqual(texts(html,'h2,h3,h4'),[]);
});

test('short fragments directly under an unreliable table are absorbed into its crop; prose and other columns are not',async()=>{
  const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const cell=(str,x,y)=>({str,x,y,h:12,w:str.length*6});
  const para=(str,x,y)=>({str,x,y,h:12,w:str.length*6});
  const ragged=[['1856','1.5','6.8'],['1957','4.7'],['42.1','42.1','54.6'],['8.3'],['23.3','15.1','20.1'],['9.9','8.8','7.7']].flatMap((r,k)=>r.map((c,j)=>cell(c,[60,200,420][j],700-k*14)));
  const items=[...ragged,
    para('1983 44.5 44.3 35.0 28.2 Total Return',60,600),para('Standard & Poor 15 3/4 year annual compounded rate 7.0%',60,586),cell('TBK Overall rate',60,572),cell('20.0%',420,572),
    para('The first long paragraph after the table is ordinary prose with plenty of words in it, enough that it is clearly text.',60,540),para('and it carries on for a second line of prose here, so that nothing could mistake it for a table fragment.',60,526)];
  const snaps=[];
  const a=await pdfToArticle(buildPDF([]),'file:///scan.pdf',{pdfjs,ocr:async()=>items,snapshot:async(n,box)=>{snaps.push(box);return 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';}});
  assert.equal(snaps.length,1);
  assert.ok(snaps[0].bottom<=586,'the crop reaches down to the last absorbed fragment');
  assert.doesNotMatch(a.html,/Total Return|compounded rate|TBK Overall/,'absorbed fragments, including a one-row table remnant, are not repeated as text');
  assert.ok(snaps[0].bottom<=572,'the crop includes the one-row remnant too');
  assert.match(a.html,/The first long paragraph after the table/);
});

test('a heading repeated on nearly every page is a running header, not a chapter break or an ornament',()=>{
  // Sits just below the margin zone, so the margin-based header stripper does not catch it.
  const pageN=n=>page([{str:'The Greenwald Method',x:60,y:690,h:12,w:150,bold:true},...column([`Lecture page ${n} begins with ordinary prose about valuing a business carefully here.`,'and it carries on for a second line of the very same ordinary teaching text.','','A closing paragraph for this page so that there is a little more body text to read.'],{y0:640})]);
  const html=layoutToHTML(Array.from({length:10},(_,n)=>pageN(n)));
  assert.deepEqual(texts(html,'h1'),[],'ten pages with one header each are one document, not ten chapters');
  assert.equal(body(html).querySelectorAll('hr').length,0,'and the header is not repeated as an ornament either');
  assert.equal(texts(html).length,20,'two paragraphs per page, and the header text is in none of them');
  assert.doesNotMatch(body(html).textContent,/Greenwald Method/);
});

// ---- unreliable OCR pages become page images ----
const JPEG='data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';
const proseItems=(tag)=>[`${tag} recognised words that read well enough to be trusted as the real text of the page.`,'and a second line of the same recognised prose, again clean enough to be believed.'].map((str,k)=>({str,x:60,y:700-k*14,h:12,w:str.length*6}));
function buildPagedPDF(texts){
  const objs=['<< /Type /Catalog /Pages 2 0 R >>',`<< /Type /Pages /Kids [${texts.map((_,i)=>`${3+i*2} 0 R`).join(' ')}] /Count ${texts.length} >>`];
  texts.forEach((t,i)=>{const stream=t?`BT /F1 12 Tf 14 TL 60 700 Td (${t}) Tj T* (${t} continues on a second line of real text.) Tj ET`:'';
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 ${3+texts.length*2} 0 R >> >> /Contents ${4+i*2} 0 R >>`,`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);});
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  let out='%PDF-1.4\n';const offsets=[];objs.forEach((o,i)=>{offsets.push(out.length);out+=`${i+1} 0 obj\n${o}\nendobj\n`;});
  const xref=out.length;out+=`xref\n0 ${objs.length+1}\n0000000000 65535 f \n${offsets.map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Size ${objs.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(out);
}
test('a scanned page whose recognition is unreliable is included as an image of the page, not as guessed text',async()=>{
  const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const calls=[];
  const a=await pdfToArticle(buildPDF([]),'file:///fax.pdf',{pdfjs,ocr:async()=>Object.assign(proseItems('Garbled'),{confidence:41}),snapshot:async(n,box)=>{calls.push([n,box]);return JPEG;}});
  assert.equal(calls.length,1);assert.equal(calls[0][0],1);assert.ok(calls[0][1].x1>=590&&calls[0][1].top>=790,'the whole page is captured');
  assert.match(a.html,/<img[^>]+src="data:image\/jpeg/);assert.doesNotMatch(a.html,/Garbled recognised words/);
  assert.equal(a.extraction.imagePages,1);assert.ok(a.warnings.some(w=>/image/i.test(w)&&/1 page/.test(w)));
});
test('a confident recognition (at or above the bar) stays as text',async()=>{
  const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');let snaps=0;
  const a=await pdfToArticle(buildPDF([]),'file:///clean.pdf',{pdfjs,ocr:async()=>Object.assign(proseItems('Clean'),{confidence:86}),snapshot:async()=>{snaps+=1;return JPEG;}});
  assert.match(a.html,/Clean recognised words/);assert.equal(snaps,0);assert.equal(a.extraction.ocrPages,1);
});
test('a page image appears in reading order between the text pages around it',async()=>{
  const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const a=await pdfToArticle(buildPagedPDF(['First page has a real text layer with ordinary words',null,'Third page also has a real text layer with ordinary words']),'https://example.com/mix.pdf',{pdfjs,ocr:async()=>Object.assign(proseItems('Noise'),{confidence:30}),snapshot:async()=>JPEG});
  const order=[...body(a.html).children].map(n=>n.tagName==='P'&&n.querySelector('img')?'IMG':n.textContent.slice(0,5));
  assert.deepEqual(order,['First','IMG','Third']);
});
test('with no way to capture the page, an unreliable page is left out and a warning says so; an all-unreadable file still fails clearly',async()=>{
  const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const mixed=await pdfToArticle(buildPagedPDF(['First page has a real text layer with ordinary words',null]),'https://example.com/mix.pdf',{pdfjs,ocr:async()=>Object.assign(proseItems('Noise'),{confidence:30}),snapshot:false});
  assert.doesNotMatch(mixed.html,/Noise recognised/);assert.ok(mixed.warnings.some(w=>/could not be read/i.test(w)));
  await assert.rejects(pdfToArticle(buildPDF([]),'file:///x.pdf',{pdfjs,ocr:async()=>Object.assign(proseItems('Noise'),{confidence:30}),snapshot:false}),{code:'NO_TEXT'});
});

test('image-only PDFs fail loudly instead of producing an empty book',()=>{
  assert.throws(()=>layoutToArticle([page([]),page([])],{url:'https://example.com/scan.pdf',info:{}}),{code:'NO_TEXT'});
});

test('article is a normal PageLeaf article that makeEPUB accepts, with review warnings',async()=>{
  const items=column([{text:'Letter Title',h:20},{text:'First paragraph of the letter is here',indent:true},'and wraps onto a second line.','',{text:'Section One',h:15},{text:'Body under section one begins',indent:true},'and ends here.']);
  const article=layoutToArticle([page(items)],{url:'https://example.com/l.pdf',info:{}});
  assert.equal(article.extraction.mode,'pdf');assert.equal(article.extraction.status,'review_required');
  assert.ok(article.warnings.some(w=>/PDF/.test(w)));assert.ok(article.words>10);assert.equal(article.lang,'en');
  const epub=await globalThis.Pagebound.makeEPUB([article],{profile:'standard'});
  const zip=await JSZip.loadAsync(epub.bytes);
  const chapter=await zip.file('OEBPS/article-1.xhtml').async('string');
  assert.match(chapter,/First paragraph of the letter is here and wraps onto a second line\./);
  assert.match(await zip.file('OEBPS/nav.xhtml').async('string'),/Section One/);
});

// ---- Real PDF end to end (tiny hand-built PDF, parsed by pdf.js) ----
function buildPDF(lines,{title}={}){
  const esc=s=>s.replace(/[\\()]/g,'\\$&');
  let stream='BT /F1 12 Tf 14 TL 60 700 Td\n';for(const l of lines)stream+=l===''?'T*\n':`(${esc(l)}) Tj T*\n`;stream+='ET';
  const objs=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,`<< /Title (${title||''}) /Author (Test Author) >>`];
  let out='%PDF-1.4\n';const offsets=[];objs.forEach((o,i)=>{offsets.push(out.length);out+=`${i+1} 0 obj\n${o}\nendobj\n`;});
  const xref=out.length;out+=`xref\n0 ${objs.length+1}\n0000000000 65535 f \n${offsets.map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Size ${objs.length+1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(out);
}
test('pdfToArticle parses real PDF bytes through pdf.js',async()=>{
  const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const bytes=buildPDF(['The first paragraph of a real PDF wraps across','two lines of ordinary text.','','The second paragraph stands alone here.'],{title:'Hand Built Letter'});
  assert.equal(isPDFBytes(bytes),true);
  const article=await pdfToArticle(bytes,'https://example.com/hand.pdf',{pdfjs});
  assert.equal(article.title,'Hand Built Letter');assert.equal(article.author,'Test Author');assert.equal(article.extraction.pages,1);
  assert.deepEqual(texts(article.html),['The first paragraph of a real PDF wraps across two lines of ordinary text.','The second paragraph stands alone here.']);
});

test('fetchArticle turns a PDF response into a PDF article and asks the server for PDFs',async()=>{
  const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const bytes=buildPDF(['A letter that lives behind a plain PDF link, with enough words to count as text.'],{title:'Fetched Letter'});
  let accept;
  const article=await fetchArticle('https://example.com/letters/2022ltr.pdf#page=2',{pdfjs,fetcher:async(url,options)=>{accept=options.headers.Accept;return new Response(bytes,{headers:{'content-type':'application/pdf','content-length':String(bytes.length)}});}});
  assert.match(accept,/application\/pdf/);
  assert.equal(article.title,'Fetched Letter');assert.equal(article.extraction.mode,'pdf');
  assert.equal(article.originalURL,'https://example.com/letters/2022ltr.pdf');assert.equal(article.extraction.fetchedBytes,bytes.length);
});

test('a .pdf URL served as octet-stream is still read as a PDF; other octet-streams are not',async()=>{
  const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const bytes=buildPDF(['Served with a generic content type but it is still plainly a PDF file inside.']);
  const serve=()=>async()=>new Response(bytes,{headers:{'content-type':'application/octet-stream'}});
  assert.equal((await fetchArticle('https://example.com/dl/letter.pdf',{pdfjs,fetcher:serve()})).extraction.mode,'pdf');
  await assert.rejects(fetchArticle('https://example.com/dl/blob',{pdfjs,fetcher:serve()}),/does not return an HTML article/);
});

test('PDFs have their own size ceiling and never save a partial conversion',async()=>{
  const bytes=buildPDF(['Some text that would convert fine if the size limit allowed it to be read.']);
  await assert.rejects(fetchArticle('https://example.com/big.pdf',{maxPdfBytes:50,fetcher:async()=>new Response(bytes,{headers:{'content-type':'application/pdf'}})}),/too large/);
});

function buildTwoPagePDF(){
  const s1='BT /F1 12 Tf 14 TL 60 700 Td (This page has a real text layer on page one, with plenty of words in it.) Tj T* (And a second line so the page clearly counts as a page of real text.) Tj ET';
  const objs=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${s1.length} >>\nstream\n${s1}\nendstream`,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << >> /Contents 7 0 R >>','<< /Length 0 >>\nstream\n\nendstream'];
  let out='%PDF-1.4\n';const offsets=[];objs.forEach((o,i)=>{offsets.push(out.length);out+=`${i+1} 0 obj\n${o}\nendobj\n`;});
  const xref=out.length;out+=`xref\n0 ${objs.length+1}\n0000000000 65535 f \n${offsets.map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Size ${objs.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(out);
}
