/* Shared extraction for independently fetched documents and browser capture. */
(function(root){
  const cleanupSelector='script,style,nav,form,button,input,select,textarea,[role="dialog"],[role="navigation"],[hidden],.advertisement,.adsbygoogle,[data-ad-slot],[aria-label="Advertisement"],#comments,.comment-list,.content-gate-obscure';
  const gateSelector='[class*="content-gate" i],[id*="content-gate" i],[class*="paywall" i],[id*="paywall" i],[data-testid*="paywall" i],.gh-post-upgrade-cta,.gh-paid-content-cta,[class*="regwall" i],[class*="reg-wall" i],[class*="meter-wall" i],[class*="meteredContent" i],[class*="member-gate" i],[class*="subscriber-only" i],[class*="members-only" i],[class*="locked-content" i]';
  const obscureSelector='.content-gate-obscure,[class*="paywall-fade" i],[class*="truncate-fade" i],[class*="content-fade" i]';
  const gateTextPattern=/\b(access the full (transcript|article|post|story|episode|content)|continue reading|read the (full|rest of)|unlock (this|the) (full )?(article|post|story|transcript|episode)|this (post|article|transcript|story|episode) is for (paid )?(subscribers|members)|for (paid )?(subscribers|members) only|already a (paid )?(subscriber|member)|(?:log ?in|sign ?in|register|subscribe)\b.{0,80}\b(?:to (?:read|view|unlock|access|continue)|for full access))\b/i;
  const fail=(message,code)=>Object.assign(new Error(message),{code});
  const normalizeText=input=>String(input||'').replace(/\s+/g,' ').trim();
  const wordCount=input=>normalizeText(input).split(/\s+/).filter(Boolean).length;
  function spacedText(el){
    const parts=[];
    const walker=el.ownerDocument.createTreeWalker(el,4);
    while(walker.nextNode())parts.push(walker.currentNode.nodeValue||'');
    return normalizeText(parts.join(' '));
  }
  function hasGateText(el){
    if(el.matches('html,body,main')||el.closest('script,style,template,[hidden]'))return false;
    const text=spacedText(el);
    return text.length>=10&&text.length<=1500&&gateTextPattern.test(text);
  }
  function detectAccessGate(doc,container,words){
    if(container?.querySelector(obscureSelector))return true;
    if(container&&[...container.querySelectorAll(gateSelector)].some(hasGateText))return true;
    if(words<1200&&[...doc.querySelectorAll(gateSelector)].some(hasGateText))return true;
    return false;
  }
  function getLinkDensity(el){
    const textLength=normalizeText(el.textContent||'').length||1;
    const linkTextLength=[...el.querySelectorAll('a')].map(a=>a.textContent||'').join(' ').length;
    return linkTextLength/textLength;
  }
  function scoreCandidate(el){
    const text=normalizeText(el.textContent||'');
    const words=wordCount(text);
    const paragraphs=el.querySelectorAll('p').length;
    const headings=el.querySelectorAll('h1,h2,h3').length;
    const linkDensity=getLinkDensity(el);
    const classAndId=`${el.className||''} ${el.id||''}`.toLowerCase();
    let score=Math.min(50,words/30)+Math.min(30,paragraphs*3)+Math.min(10,headings*2);
    if(el.matches('article'))score+=30;
    if(el.matches('main,[role="main"]'))score+=20;
    if(el.matches('td')&&words>500)score+=25;
    if(/article|post|entry|content|story|body|reader/.test(classAndId))score+=20;
    if(/comment|footer|header|nav|sidebar|menu|related|promo|ad|share|subscribe/.test(classAndId))score-=35;
    if(linkDensity>0.35)score-=35;
    if(linkDensity<0.12)score+=15;
    if(words<150)score-=25;
    return score;
  }
  function detectBrowserReader(doc){
    const markers=['[class*="speedreader" i]','[id*="speedreader" i]','[class*="reader-mode" i]','[id*="reader-mode" i]','[class*="readability" i]','[id*="readability" i]','.reader','#reader'];
    const hasMarker=markers.some(selector=>doc.querySelector(selector));
    const candidates=[...doc.querySelectorAll('article,main,[role="main"],.reader,.reader-mode,.article-content,.post-content,.entry-content')];
    let best=null,bestScore=0;
    for(const el of candidates){
      const score=scoreCandidate(el);
      if(score>bestScore){best=el;bestScore=score;}
    }
    if(!best||bestScore<30)return null;
    if(wordCount(best.textContent||'')<300)return null;
    const totalNoise=doc.querySelectorAll('nav,aside,footer,form,iframe').length;
    const rootNoise=best.querySelectorAll('nav,aside,footer,form,iframe').length;
    const linkDensity=getLinkDensity(best);
    const looksSimplified=totalNoise<=4&&rootNoise<=2&&linkDensity<0.15;
    if(!hasMarker&&!looksSimplified)return null;
    return {node:best,hasMarker};
  }
  function extractSelection(source,doc,selection){
    const sel=selection!==undefined?selection:(source.defaultView?.getSelection?.()||(typeof globalThis.getSelection==='function'?globalThis.getSelection():null));
    if(!sel||!sel.rangeCount)return null;
    const text=normalizeText(sel.toString()||'');
    if(wordCount(text)<80)return null;
    const container=doc.createElement('div');
    for(let i=0;i<sel.rangeCount;i+=1)container.appendChild(sel.getRangeAt(i).cloneContents());
    if(!container.textContent.trim()){
      const p=doc.createElement('p');p.textContent=text;container.appendChild(p);
    }
    return container;
  }
  function legacyParagraphs(node,doc){
    const section=doc.createElement('section');section.append(...[...node.childNodes].map(n=>n.cloneNode(true)));
    // Font elements can span blocks in old browser HTML. Unwrap without reparsing
    // partial HTML strings, which can lose content or invent invalid paragraphs.
    [...section.querySelectorAll('font,center')].reverse().forEach(n=>n.replaceWith(...n.childNodes));
    return section;
  }
  // A byline is a person or publication. Pages also expose "About the author.", "Posted on …" or a bare timestamp in the
  // same slot, so those are rejected and the page's own author metadata is used instead.
  const cleanByline=text=>{
    const t=String(text||'').replace(/\s+/g,' ').trim().replace(/^by\s+/i,'');
    if(!t||t.length>80)return '';
    if(/^(about|posted|published|updated|written|share|follow|subscribe|filed|categor|tags?)\b/i.test(t))return '';
    if(/\d{4}-\d{2}-\d{2}|\b(19|20)\d\d\b.*\d{1,2}:\d{2}|^\W*\d/.test(t))return '';
    return t;
  };
  function jsonLdAuthor(doc){
    for(const script of doc.querySelectorAll('script[type="application/ld+json"]')){
      try{
        const data=JSON.parse(script.textContent),nodes=Array.isArray(data)?data:[data,...(data['@graph']||[])];
        for(const node of nodes){const a=Array.isArray(node?.author)?node.author[0]:node?.author;const name=typeof a==='string'?a:a?.name;if(name)return name;}
      }catch{/* malformed metadata is common; ignore it */}
    }
    return '';
  }
  const sameTitle=(a,b)=>{const n=t=>String(t||'').toLowerCase().replace(/[^a-z0-9]+/g,'');const x=n(a),y=n(b);return x.length>=6&&(x===y||y.startsWith(x)||x.startsWith(y));};
  function fromDocument(source,url,{mode='url',selection}={}){
    const doc=source.cloneNode(true),parsedURL=new URL(url),host=parsedURL.hostname.replace(/^www\./,'');
    // A fetched document's base is the URL it was fetched from; a live page's own baseURI also honours its <base> tag.
    const base=mode==='url'?url:(source.baseURI && /^https?:/.test(source.baseURI)?source.baseURI:url);
    const liveImages=[...source.querySelectorAll('img')];
    [...doc.querySelectorAll('img')].forEach((img,i)=>{
      const original=liveImages[i];
      const src=(mode==='browser'?original?.currentSrc:null)||img.getAttribute('data-src')||img.getAttribute('data-original')||img.getAttribute('src')||img.getAttribute('srcset')?.split(',')[0].trim().split(/\s+/)[0];
      if((Number(img.getAttribute('width'))>0&&Number(img.getAttribute('width'))<=2)||(Number(img.getAttribute('height'))>0&&Number(img.getAttribute('height'))<=2)||/amazon-adsystem\.com\/e\/ir/.test(src||'')){img.remove();return;}
      const resolved=src?.startsWith('data:')?src:src?root.Pagebound.safeURL(src,base):null;
      if(resolved)img.setAttribute('src',resolved);
      img.removeAttribute('srcset');img.removeAttribute('loading');
    });
    doc.querySelectorAll('a[name]').forEach(a=>{if(!a.id)a.id=a.getAttribute('name');});
    // Class-driven emphasis is only visible in a live page's computed style; record it before Readability strips styling.
    if(mode==='browser'&&source.defaultView?.getComputedStyle){
      const view=source.defaultView,sel='span,font,a,label,mark,cite,q,small,u,td,li,p,blockquote';
      const live=[...source.querySelectorAll(sel)],copy=[...doc.querySelectorAll(sel)];
      live.forEach((el,i)=>{
        const target=copy[i];if(!target||!el.parentElement||!el.textContent.trim())return;
        const now=view.getComputedStyle(el),before=view.getComputedStyle(el.parentElement);
        const bold=w=>/^(bold|bolder)$/i.test(w)||Number(w)>=600,italic=v=>/^(italic|oblique)/i.test(v);
        const css=[bold(now.fontWeight)&&!bold(before.fontWeight)?'font-weight:700':'',italic(now.fontStyle)&&!italic(before.fontStyle)?'font-style:italic':''].filter(Boolean).join(';');
        if(css)target.setAttribute('style',[target.getAttribute('style')?.trim().replace(/;$/,''),css].filter(Boolean).join(';'));
      });
    }
    root.Pagebound.emphasizeDOM(doc.body);
    let reader;try{reader=new root.Readability(doc.cloneNode(true),{charThreshold:150,keepClasses:false}).parse();}catch{}
    let container=null,extractor='readability',known=false;

    // In browser capture mode, honor explicit user text selections first,
    // and Brave Speedreader / explicit reader-mode DOMs before site adapters.
    const browserReader=mode==='browser'?detectBrowserReader(doc):null;
    if(mode==='browser'){
      const selected=extractSelection(source,doc,selection);
      if(selected){container=selected;extractor='selection';known=true;}
      else if(browserReader?.hasMarker){container=browserReader.node.cloneNode(true);extractor='browser-reader-mode';known=true;}
    }

    if(!container){
      if(host==='paulgraham.com'){
        const fonts=[...doc.querySelectorAll('font[size="2"][face="verdana"]')].filter(n=>n.textContent.trim().length>400);
        if(fonts.length){
          let body=fonts[0];
          // Some essays close the first font before a table, then continue in a
          // sibling paragraph/font. Select the shared article cell in that case.
          if(fonts.some(n=>!body.contains(n))){let common=body;while(common&&!fonts.every(n=>common.contains(n)))common=common.parentElement;if(common?.tagName==='TD')body=common;}
          const copy=body.cloneNode(true);
          copy.querySelectorAll('table').forEach(t=>{if(/Want to start a startup\?/.test(t.textContent)&&t.textContent.length<300)t.remove();});
          // The cell may include a title banner outside the text region.
          if(body.tagName==='TD')[...copy.children].filter(n=>n.tagName==='IMG'||n.tagName==='BR').forEach(n=>n.remove());
          container=legacyParagraphs(copy,doc);extractor='paulgraham-legacy-v2';known=true;
        }
      }else if(host==='martinfowler.com'&&doc.querySelector('main > .paperBody')){
        container=doc.createElement('section');
        doc.querySelectorAll('main > .paperBody, main > .appendix').forEach(n=>container.append(n.cloneNode(true)));
        extractor='martinfowler-body-and-appendices-v1';known=true;
      }else if(host==='mrkaran.dev'&&doc.querySelector('main main')){
        container=doc.querySelector('main main').cloneNode(true);extractor='karan-main-v1';known=true;
      }else if(host==='waitbutwhy.com'&&doc.querySelector('article .entry-content')){
        container=doc.querySelector('article .entry-content').cloneNode(true);
        let recommendations=false;
        for(const child of [...container.children]){
          const text=child.textContent.trim();
          if(/^(Two related WBW posts:|More things to reflect on:|Three more Wait But Why mind-benders:|Some other popular Wait But Why posts:)/.test(text))recommendations=true;
          if(/^Sources:/.test(text))recommendations=false;
          const note=child.matches('.footnotes,.footnotes2');
          const promo=/^(PDF: )?We made a fancy PDF of this post|^You can buy a PDF of this post|^If you like Wait But Why, sign up|^To support Wait But Why, visit our Patreon/.test(text);
          if(child.matches('#social-ads,script,style')||promo||/^_+$/.test(text)||(recommendations&&!note))child.remove();
        }
        extractor='waitbutwhy-body-and-notes-v1';known=true;
      }else if(host==='allthingsdistributed.com'&&doc.querySelector('[itemprop="articleBody"]')){
        container=doc.querySelector('[itemprop="articleBody"]').cloneNode(true);
        const related=container.querySelector('#recommended-posts');
        if(related){for(let node=related;node;){const next=node.nextSibling;node.remove();node=next;}}
        extractor='vogels-article-body-v1';known=true;
      }else if(host==='colossus.com'&&doc.querySelector('article.transcript .transcript__content')){
        container=doc.querySelector('article.transcript .transcript__content').cloneNode(true);
        container.querySelectorAll('.transcript__speaker').forEach(span=>{
          const strong=doc.createElement('strong');strong.textContent=span.textContent;span.replaceWith(strong);
        });
        extractor='colossus-transcript-v1';known=true;
      }else if(browserReader){
        container=browserReader.node.cloneNode(true);extractor='browser-reader-mode';
      }else{
        const candidates=[...doc.querySelectorAll('[itemprop="articleBody"],article .entry-content,article .post-content')].filter(n=>n.textContent.trim().length>300).sort((a,b)=>b.textContent.length-a.textContent.length);
        if(!candidates.length)candidates.push(...[...doc.querySelectorAll('article')].filter(n=>n.textContent.trim().length>300).sort((a,b)=>b.textContent.length-a.textContent.length));
        if(candidates.length){container=candidates[0].cloneNode(true);extractor='semantic-article-v1';}
      }
    }

    if(!container && reader?.content){container=doc.createElement('section');container.innerHTML=reader.content;}
    if(mode==='browser'&&(!container||container.textContent.trim().length<150)){
      const raw=doc.querySelector('article')||doc.querySelector('main')||doc.body;
      if(raw&&wordCount(raw.textContent||'')>=80){container=raw.cloneNode(true);extractor='raw-page';}
    }
    if(!container || container.textContent.trim().length<150)throw fail('The fetched HTML does not contain a readable full article. A rendered-page fetch is needed.','NEEDS_RENDERING');
    const accessGated=detectAccessGate(doc,container,wordCount(container.textContent||''));
    if(mode==='url'&&accessGated)throw fail('This page appears to require signing in or membership. Retrying with your browser session.','ACCESS_GATED');
    const richContent=container.querySelectorAll('svg,math,canvas,video,iframe').length;
    container.querySelectorAll(cleanupSelector).forEach(n=>n.remove());
    container.querySelectorAll('noscript').forEach(n=>n.remove());
    // X / Twitter pages are mostly avatars, icons and card thumbnails that cannot be fetched offline; leave them out.
    if(host==='x.com'||host==='twitter.com')container.querySelectorAll('img,picture').forEach(n=>n.remove());
    const box=root.Pagebound.cleanHTML(container.innerHTML,base),info=root.Pagebound.inspect(box);
    if(!box.textContent.trim())throw fail('No article text survived extraction.','NEEDS_RENDERING');
    const canonical=root.Pagebound.safeURL(doc.querySelector('link[rel="canonical"]')?.getAttribute('href')||url,url);
    const canonicalURL=new URL(canonical);canonicalURL.hash='';
    const title=reader?.title||source.title||parsedURL.hostname;
    const metaAuthor=doc.querySelector('meta[name="author"]')?.content,articleAuthor=doc.querySelector('meta[property="article:author"]')?.content;
    const author=cleanByline(reader?.byline)||cleanByline(metaAuthor)||cleanByline(/^https?:/.test(articleAuthor||'')?'':articleAuthor)||cleanByline(jsonLdAuthor(doc))||cleanByline(doc.querySelector('[rel="author"]')?.textContent)||(host==='paulgraham.com'?'Paul Graham':host==='martinfowler.com'?'Martin Fowler':'');
    // The page's own title heading, repeated at the top of the body, is shown by the reader and the EPUB already.
    // A leading element whose entire text is the title: a bare heading, or a thin wrapper around one (<div><h2><a>…).
    const lead=box.firstElementChild;
    if(lead&&sameTitle(lead.textContent,title)&&(/^H[1-3]$/.test(lead.tagName)||(lead.querySelector('h1,h2,h3')&&lead.textContent.trim().length<=title.length*1.3+10)))lead.remove();
    const signals=[];
    if(accessGated)signals.push('This page appears gated behind a login or membership wall. Sign in on the site in your browser, then use Reload with page rendering or Capture open page.');
    if(doc.querySelector('link[rel="next"]'))signals.push('Possible pagination: all pages have not been verified.');
    if([...source.querySelectorAll('button,a')].some(n=>/^(load more|continue reading|read full (article|story))$/i.test(n.textContent.trim())))signals.push('A continuation control exists; check whether more article text is available.');
    if(richContent)signals.push('Embedded media, live charts, or equations may need a fallback.');
    if(!known)signals.push('Completeness has not been independently verified for this site.');
    return {id:crypto.randomUUID(),title,author,site:reader?.siteName||parsedURL.hostname,published:reader?.publishedTime||'',url:canonicalURL.href,originalURL:url,html:box.innerHTML,lang:reader?.lang||source.documentElement.lang||'und',dir:reader?.dir||source.documentElement.dir||'ltr',savedAt:Date.now(),words:info.words,warnings:[...info.warnings,...signals],assets:{},extraction:{mode,extractor,status:signals.length?'review_required':'extracted',completeVerified:false,accessGated}};
  }
  root.PageboundExtract={fromDocument};
  root.PageLeafExtract=root.PageboundExtract;
})(globalThis);
