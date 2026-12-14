'use strict';

(function(){
    const panel = document.getElementById('page-overstock');
    const byId = id=>document.getElementById(id);
    const status = byId('overstockStatus');
    const maxFile = byId('overstockMaximum'), valuationFiles = byId('overstockValuation');
    const store = byId('overstockStore'), search = byId('overstockSearch');
    const download = byId('overstockDownload');
    const rows = byId('overstockRows');
    const maxMaps = byId('overstockMaxMappings');
    let worker, serial=0, offset=0, maxName='', pageRequest=0, searchTimer;
    const awaiting = new Map();
    const authorized = ()=>nemsCanUseOverstock();
    function dispose() {
        worker?.terminate();
        worker=undefined;
        for (const item of awaiting.values()) item.reject(Error('Stock comparison was closed.'));
        awaiting.clear();
        pageRequest++;
        clearTimeout(searchTimer);
        offset=0;
        maxName='';
        rows.replaceChildren();
        maxMaps.replaceChildren();
        store.replaceChildren(new Option('All locations',''));
        status.textContent='';
        byId('overstockCounts').textContent='';
        byId('overstockPage').textContent='';
        byId('overstockPrevious').disabled=true;
        byId('overstockNext').disabled=true;
        download.disabled=true;
        maxFile.value=valuationFiles.value=search.value='';
    }
    document.addEventListener('nems:logout',dispose);
    function call(type,data={},transfer=[]) {
        if (!authorized()) return Promise.reject(Error('Overstock is restricted to OPC.'));
        if (!worker) {
            worker = new Worker('/nems-overstock-worker.js?v=stock-difference-2');
            worker.onmessage = ({data:{id,result,error}})=>{
                const request=awaiting.get(id);
                awaiting.delete(id);
                if (request) error ? request.reject(Error(error)) : request.resolve(result);
            };
            worker.onerror = ()=>{
                status.textContent='Could not start stock comparison. Reopen NEMS and try again.';
                worker?.terminate();
                worker=undefined;
                for (const item of awaiting.values()) item.reject(Error('Stock comparison worker stopped.'));
                awaiting.clear();
            };
        }
        const id=++serial;
        return new Promise((resolve,reject)=>{
            awaiting.set(id,{resolve,reject});
            worker.postMessage({id,type,data},transfer);
        });
    }
    const signedQuantity = value => value == null ? '' : value > 0 ? '+'+value : String(value);
    const td = text=>{const cell=document.createElement('td');cell.textContent=text ?? '';return cell;};
    function renderState(data) {
        const selected=store.value;
        const choices=data.sites.map(([id,name])=>new Option(name,id));
        store.replaceChildren(new Option('All locations',''),...choices);
        store.value=data.sites.some(([id])=>id===selected)?selected:'';
        byId('overstockCounts').textContent=`${data.maxRows.toLocaleString()} Max Stock rows · ${data.barter.length} Barter stores imported · ${data.mapped} mapped`;
        download.disabled=!data.maxRows;
        const mappingOrder = site => !site.target ? 0 : site.target==='NOT_OPEN' ? 2 : 1;
        const sorted = [...data.maxMappings].sort((a,b)=>
            mappingOrder(a)-mappingOrder(b) || a.name.localeCompare(b.name));
        const branchName = name => name.split(',')[0].trim().toLocaleLowerCase();
        maxMaps.replaceChildren(...sorted.map(site=>{
            const line=document.createElement('tr'), field=document.createElement('select'), fieldCell=td('');
            field.setAttribute('aria-label','Barter store for '+site.name);
            const candidates = site.target ? [] : data.barter.filter(barter=>
                !barter.target && branchName(barter.name)===branchName(site.name));
            const suggested = candidates.length===1 ? candidates[0] : null;
            const options = [new Option('Unmapped',''),new Option('Not open yet','NOT_OPEN')];
            if (suggested) options.push(new Option('Possible match: '+suggested.name,suggested.id));
            for (const barter of data.barter) {
                if (barter.id!==suggested?.id) options.push(new Option(barter.name,barter.id));
            }
            field.replaceChildren(...options);
            field.value=site.target;
            field.onchange=async()=>{
                field.disabled=true;
                try {
                    renderState(await call('maxLink',{source:site.id,target:field.value}));
                    await renderPage();
                }catch(error){field.value=site.target;status.textContent=error.message;}
                finally{field.disabled=false;}
            };
            fieldCell.append(field);
            if (suggested) {
                const hint=document.createElement('small');
                hint.className='muted';
                hint.textContent='Possible match: '+suggested.name+'. Verify before selecting.';
                fieldCell.append(hint);
            }
            line.append(td(site.name),fieldCell);
            return line;
        }));
    }
    async function renderPage() {
        const current=++pageRequest;
        const result=await call('page',{store:store.value,search:search.value,offset});
        if(current!==pageRequest || !authorized()) return;
        if (offset>=result.total && offset) {offset=0;await renderPage();return;}
        rows.replaceChildren(...result.records.map(row=>{
            const line=document.createElement('tr');
            const limit=td(''), input=document.createElement('input');
            input.type='number';input.step='any';input.min='0';input.value=row.max ?? '';
            input.style.width='8rem';
            input.setAttribute('aria-label','Max Stock for '+row.store+' SKU '+row.stock);
            limit.append(input);
            const onhand=td(row.onhand), over=td(signedQuantity(row.over)), remark=td(row.remark);
            input.onchange=async()=>{
                input.disabled=true;
                try {
                    const saved=await call('edit',{sheetIndex:row.sheetIndex,rowIndex:row.rowIndex,value:input.value});
                    row.max=Number(input.value);
                    onhand.textContent=saved.onhand ?? '';
                    over.textContent=signedQuantity(saved.over);
                    remark.textContent=saved.remark;
                } catch(error) {
                    input.value=row.max ?? '';
                    status.textContent=error.message;
                } finally {input.disabled=false;}
            };
            line.append(td(row.store),td(row.stock),td(row.name),limit,onhand,over,remark);
            return line;
        }));
        byId('overstockPage').textContent=result.total ? `${offset+1}–${offset+result.records.length} of ${result.total}` : 'No matching Max Stock rows';
        byId('overstockPrevious').disabled=!offset;
        byId('overstockNext').disabled=offset+result.limit>=result.total;
    }
    maxFile.onchange=async()=>{
        const file=maxFile.files[0]; if(!file)return;
        maxFile.disabled=valuationFiles.disabled=true;
        status.textContent='Reading the Max Stock workbook…';
        try{
            const buffer=await file.arrayBuffer();
            renderState(await call('maximum',{buffer},[buffer]));
            maxName=file.name.replace(/\.xlsx$/i,'');
            offset=0;
            await renderPage();
            status.textContent='Max Stock workbook loaded.';
        }catch(error){status.textContent=error.message;}
        finally{maxFile.disabled=valuationFiles.disabled=false;maxFile.value='';}
    };
    valuationFiles.onchange=async()=>{
        const files=[...valuationFiles.files]; if(!files.length)return;
        maxFile.disabled=valuationFiles.disabled=true;
        const messages=[];
        try{
            for(const file of files){
                if(!authorized())return;
                status.textContent='Reading '+file.name+'…';
                try{
                    const buffer=await file.arrayBuffer();
                    const result=await call('valuation',{buffer},[buffer]);
                    renderState(result);
                    messages.push(`${file.name}: ${result.added} stores imported (${result.replaced} replaced).`);
                    if(result.maxMappings.some(site=>!site.target)) maxMaps.closest('details').open=true;
                }catch(error){messages.push(file.name+': '+error.message);}
            }
            await renderPage();
            status.textContent=messages.join(' ');
        }finally{maxFile.disabled=valuationFiles.disabled=false;valuationFiles.value='';}
    };
    const showPageError = error=>{status.textContent=error.message;};
    store.onchange=()=>{offset=0;renderPage().catch(showPageError);};
    search.oninput=()=>{clearTimeout(searchTimer);offset=0;searchTimer=setTimeout(()=>renderPage().catch(showPageError),200);};
    byId('overstockPrevious').onclick=()=>{offset=Math.max(0,offset-50);renderPage().catch(showPageError);};
    byId('overstockNext').onclick=()=>{offset+=50;renderPage().catch(showPageError);};
    download.onclick=async()=>{
        download.disabled=true;
        status.textContent='Preparing the Excel workbook…';
        try{
            const data=await call('download');
            if(!authorized())return;
            const url=URL.createObjectURL(new Blob([data],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
            const link=document.createElement('a');
            link.href=url;link.download=maxName+' - Overstock.xlsx';link.click();
            setTimeout(()=>URL.revokeObjectURL(url),1000);
            status.textContent='Overstock workbook downloaded.';
        }catch(error){status.textContent=error.message;}
        finally{download.disabled=!maxName;}
    };
})();
