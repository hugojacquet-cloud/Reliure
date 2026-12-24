/* Reliure — Sources ISBN gratuites : Sudoc et Nudger Open Data.
   Ce script est chargé avant le script principal de index.html. */
let sudocLastRequestAt=0;
let sudocAvailable=true;
let sudocUnavailableReason='';
let sudocFailureReported=false;
let nudgerImportRunning=false;

async function searchSudocMatches(book){
  if(!sudocAvailable)return [];
  const ignored=['avec','dans','pour','chez','sur','une','des','les','the','and','for','from','vol'];
  const titleTokens=matchText(book.title).split(' ').filter(word=>word.length>2&&!ignored.includes(word)).slice(0,5);
  const authorTokens=matchText(book.author).split(' ').filter(word=>word.length>2).slice(-2);
  if(!titleTokens.length||!authorTokens.length)return [];
  const query='aut='+authorTokens.join(' ')+' and mti='+titleTokens.join(' ');
  const params=new URLSearchParams({
    operation:'searchRetrieve',version:'1.1',recordSchema:'unimarc',
    maximumRecords:'12',startRecord:'1',query
  });
  const wait=Math.max(0,1100-(Date.now()-sudocLastRequestAt));
  if(wait)await sleep(wait);
  sudocLastRequestAt=Date.now();
  let raw;
  try{
    raw=await fetchSudocTextWithRetry('https://www.sudoc.abes.fr/cbs/sru/?'+params.toString(),12000);
  }catch(err){
    if(err instanceof TypeError||/failed to fetch|networkerror|load failed/i.test(String(err?.message||''))){
      sudocAvailable=false;
      sudocUnavailableReason='Accès Sudoc bloqué depuis ce navigateur (CORS ou réseau).';
      throw new Error(sudocUnavailableReason);
    }
    throw err;
  }
  const xml=new DOMParser().parseFromString(raw,'application/xml');
  if(xml.getElementsByTagName('parsererror').length)throw new Error('réponse XML Sudoc illisible');
  const records=Array.from(xml.getElementsByTagNameNS('*','recordData')),out=[];
  for(const wrapper of records){
    const record=Array.from(wrapper.children||[]).find(node=>node.localName==='record')||wrapper;
    const fields=Array.from(record.getElementsByTagNameNS('*','datafield'));
    const controls=Array.from(record.getElementsByTagNameNS('*','controlfield'));
    const values=(tag,codes)=>{
      const result=[];
      fields.filter(field=>field.getAttribute('tag')===tag).forEach(field=>{
        Array.from(field.getElementsByTagNameNS('*','subfield')).forEach(sub=>{
          if(codes.includes(sub.getAttribute('code')))result.push(String(sub.textContent||'').trim());
        });
      });
      return result.filter(Boolean);
    };
    const isbn=bestIsbnIdentifier(values('010',['a']));
    if(!isbn)continue;
    const title=values('200',['a']).join(' ').trim();
    const authorFields=fields.filter(field=>['700','701','702'].includes(field.getAttribute('tag')));
    let authors=authorFields.slice(0,3).map(field=>Array.from(field.getElementsByTagNameNS('*','subfield'))
      .filter(sub=>['a','b','c'].includes(sub.getAttribute('code')))
      .map(sub=>String(sub.textContent||'').trim()).filter(Boolean).join(' ')).filter(Boolean);
    if(!authors.length)authors=values('200',['f']);
    const publisher=[...values('214',['c']),...values('210',['c'])][0]||'';
    const date=[...values('214',['d']),...values('210',['d'])][0]||'';
    const year=(String(date).match(/(?:18|19|20)\d{2}/)||[])[0]||'';
    const ppn=controls.find(field=>field.getAttribute('tag')==='001')?.textContent?.trim()||'';
    const candidate=buildIsbnCandidate(book,{
      isbn,title,author:authors.join('; '),publisher,year,language:'',
      source:'Sudoc',sourceUrl:ppn?'https://www.sudoc.fr/'+encodeURIComponent(ppn):'https://www.sudoc.fr/'
    });
    if(candidate)out.push(candidate);
  }
  return out;
}

async function fetchSudocTextWithRetry(url,timeoutMs=12000){
  let lastError=null;
  for(let attempt=0;attempt<2;attempt++){
    try{return await fetchTextWithTimeout(url,timeoutMs);}
    catch(err){
      lastError=err;
      const message=String(err?.message||err);
      const networkFailure=err instanceof TypeError||/failed to fetch|networkerror|load failed/i.test(message);
      if(networkFailure)throw err; // CORS/network blocks will not improve through repeated browser requests.
      const retryable=/HTTP (408|429|5\d\d)|délai dépassé/i.test(message);
      if(!retryable||attempt===1)throw err;
      await sleep(2200); // Keep Sudoc requests at or below its documented one-request-per-second limit.
    }
  }
  throw lastError||new Error('Sudoc indisponible.');
}

function createNudgerCsvParser(onRow){
  let fields=[],field='',inQuotes=false,quotePending=false;
  return {push(text,final=false){
    for(let i=0;i<text.length;i++){
      const ch=text[i];
      if(inQuotes){
        if(quotePending){
          if(ch==='"'){field+='"';quotePending=false;continue;}
          inQuotes=false;quotePending=false;
        }else{if(ch==='"')quotePending=true;else field+=ch;continue;}
      }
      if(ch==='"'){inQuotes=true;continue;}
      if(ch===','){fields.push(field);field='';continue;}
      if(ch==='\n'){fields.push(field);onRow(fields);fields=[];field='';continue;}
      if(ch==='\r')continue;
      field+=ch;
    }
    if(final){
      if(quotePending){inQuotes=false;quotePending=false;}
      if(field.length||fields.length){fields.push(field);onRow(fields);fields=[];field='';}
    }
  }};
}

async function importNudgerIsbnFile(){
  if(nudgerImportRunning)return;
  if(!accessToken||!books.length){toast('Connecte-toi à Google Sheets avant l’import.');return;}
  const input=document.getElementById('nudger-isbn-file');
  const file=input?.files?.[0];
  const status=document.getElementById('nudger-import-status');
  if(!file){toast('Sélectionne d’abord le CSV Nudger extrait du ZIP.');return;}
  if(!/\.csv$/i.test(file.name||'')){toast('Sélectionne le fichier CSV extrait du ZIP Nudger.');return;}
  const targetBooks=books.filter(book=>!bookHasValidIsbn(book)&&txt(book.title));
  if(!targetBooks.length){toast('Aucun livre sans ISBN avec titre à compléter.');return;}
  const byTitle=new Map();
  targetBooks.forEach(book=>{
    const key=matchText(book.title);
    if(!key)return;
    if(!byTitle.has(key))byTitle.set(key,[]);
    byTitle.get(key).push(book);
  });
  const foundByBook=new Map();
  let header=null,rows=0,matchedRows=0,lastProgress=0;
  nudgerImportRunning=true;
  const button=document.getElementById('nudger-import-open');
  if(button)button.disabled=true;
  if(status)status.textContent='Lecture de l’export Nudger — '+(file.size/1048576).toFixed(0)+' Mo à parcourir. Le fichier reste sur cet appareil.';
  try{
    const parser=createNudgerCsvParser(fields=>{
      rows++;
      if(!header){
        header=fields.map(value=>String(value||'').trim().toLowerCase().replace(/^\uFEFF/,''));
        return;
      }
      const record={};
      header.forEach((name,index)=>record[name]=String(fields[index]||'').trim());
      const isbn=cleanIsbn(record.isbn),title=record.title||'';
      if(!isbnChecksumValid(isbn)||!title)return;
      const matches=byTitle.get(matchText(title));
      if(!matches?.length)return;
      matchedRows++;
      matches.forEach(book=>{
        const candidate={
          isbn,title,author:'',publisher:record.editeur||'',year:'',language:'',cover:'',
          source:'Nudger Open Data',sourceUrl:'https://nudger.fr/opendata/isbn',
          score:72,confidence:'low',format:record.format||'',pages:record.nb_page||'',
          note:'Nudger ne fournit pas l’auteur : vérifie que le titre, l’éditeur et l’édition correspondent.'
        };
        if(!foundByBook.has(book.id))foundByBook.set(book.id,new Map());
        foundByBook.get(book.id).set(isbn,candidate);
      });
    });
    const reader=file.stream().getReader();
    const decoder=new TextDecoder('utf-8');
    let bytesRead=0;
    while(true){
      const part=await reader.read();
      if(part.done)break;
      bytesRead+=part.value.byteLength;
      parser.push(decoder.decode(part.value,{stream:true}),false);
      if(bytesRead-lastProgress>=10485760){
        lastProgress=bytesRead;
        if(status)status.textContent='Analyse Nudger : '+(bytesRead/1048576).toFixed(0)+' / '+(file.size/1048576).toFixed(0)+' Mo lus · '+rows.toLocaleString('fr-FR')+' lignes · '+foundByBook.size+' livre(s) avec propositions.';
        await new Promise(resolve=>setTimeout(resolve,0));
      }
    }
    parser.push(decoder.decode(),true);
    const changed=[];
    targetBooks.forEach(book=>{
      const imported=foundByBook.get(book.id);
      if(!imported?.size)return;
      book.isbnSuggestions=mergeIsbnCandidates([...(book.isbnSuggestions||[]),...imported.values()]);
      book.isbnSearchResult='propositions';
      book.isbnSearchAt='';
      dirtyBooks.add(book.id);
      changed.push(book);
    });
    if(changed.length){
      if(status)status.textContent='Enregistrement de '+changed.length+' livre(s) avec des propositions Nudger…';
      await persistMetadataBooksInBatches(changed,status,10);
    }
    if(status)status.textContent='Import terminé : '+rows.toLocaleString('fr-FR')+' lignes analysées, '+matchedRows.toLocaleString('fr-FR')+' références de titre correspondantes, '+changed.length.toLocaleString('fr-FR')+' livre(s) avec propositions. Les auteurs ne figurent pas dans l’export : vérification manuelle indispensable.';
    renderIsbnMatchSummary();
    renderIsbnMatchResults();
    renderMaintenance();
    toast(changed.length+' livre(s) avec propositions Nudger.');
  }catch(err){
    if(status)status.textContent='Import interrompu : '+(err.message||err)+'. Aucun ISBN n’a été validé automatiquement.';
    toast('Import Nudger impossible : '+(err.message||err));
  }finally{
    nudgerImportRunning=false;
    if(button)button.disabled=false;
    if(input)input.value='';
  }
}
