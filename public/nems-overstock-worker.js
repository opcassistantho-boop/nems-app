'use strict';

const browserWorker = typeof importScripts === 'function';
if (browserWorker) importScripts('/nems-overstock-zip.js');
const zipReader = browserWorker ? self.JSZip : require('jszip');

function decode(value) {
    return String(value ?? '').replace(/&(amp|lt|gt|quot|apos|nbsp|#x[0-9a-f]+|#\d+);/gi,(match,entity)=>{
        const named = {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '};
        if (entity[0]!=='#') return named[entity.toLowerCase()] ?? match;
        const number = entity[1].toLowerCase()==='x' ? parseInt(entity.slice(2),16) : Number(entity.slice(1));
        return number<=0x10FFFF ? String.fromCodePoint(number) : match;
    });
}
const escapeXml = value => String(value).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'})[c]);
const key = value => String(value ?? '').normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}]/gu,'');
const sku = value => /^\d+$/.test(String(value ?? '').trim()) ? String(value).trim().replace(/^0+(?=\d)/,'') : '';
function quantity(value) {
    const text = String(value ?? '').trim().replace(/,/g,'');
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return null;
    const number = Number(text);
    return Number.isFinite(number) ? number : null;
}
const attr = (tag,name) => decode(tag.match(new RegExp('(?:^|\\s)'+name+'="([^"]*)"'))?.[1] ?? '');
const textNodes = xml => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(match=>decode(match[1])).join('');
const rowsOf = xml => xml.matchAll(/<row\b[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g);
const cellsOf = row => row.matchAll(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g);
function cellValue(cell,shared) {
    const v = cell.match(/<v>([^<]*)<\/v>/)?.[1];
    const kind = attr(cell.split('>')[0],'t');
    if (kind==='s') return shared[Number(v)] ?? '';
    if (kind==='inlineStr') return textNodes(cell);
    return decode(v);
}
function columnName(number) {
    let name = '';
    while(number>0){number--;name=String.fromCharCode(65+number%26)+name;number=Math.floor(number/26);}
    return name;
}
const columnNumber = name => [...name].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0);

async function readMaximum(input) {
    const zip = await zipReader.loadAsync(input);
    async function read(path) {
        const file = zip.file(path);
        if (!file) throw Error('The Max Stock file must be a valid Excel .xlsx workbook.');
        return file.async('string');
    }
    const [workbook,rels,strings] = await Promise.all([
        read('xl/workbook.xml'),read('xl/_rels/workbook.xml.rels'),
        zip.file('xl/sharedStrings.xml')?.async('string') ?? ''
    ]);
    const shared = [...strings.matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)].map(match=>textNodes(match[1]));
    const targets = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map(([tag])=>[attr(tag,'Id'),attr(tag,'Target')]));
    const sheets = [], stores = new Map();
    for (const [tag] of workbook.matchAll(/<sheet\b[^>]*>/g)) {
        const name = attr(tag,'name'), target = targets.get(attr(tag,'r:id')) || '';
        const path = target.startsWith('/') ? target.slice(1) : 'xl/'+target;
        if (!zip.file(path) || !path.startsWith('xl/worksheets/')) continue;
        const xml = await read(path);
        const sheet = {name,path,rows:new Map(),columns:{},header:0,right:0};
        for (const [row] of rowsOf(xml)) {
            const rowNumber = Number(attr(row.split('>')[0],'r'));
            const values = {};
            let right = 0;
            for (const [cell] of cellsOf(row)) {
                const col = attr(cell.split('>')[0],'r').replace(/\d/g,'');
                if (!col) continue;
                right = Math.max(right,columnNumber(col));
                if (!sheet.header || Object.values(sheet.columns).includes(col)) values[col] = cellValue(cell,shared);
            }
            sheet.right = Math.max(sheet.right,right);
            if (!sheet.header) {
                const headings = new Map(Object.entries(values).map(([col,value])=>[key(value),col]));
                const cols = {store:headings.get('STORENAME'),sku:headings.get('STOCKNO') || headings.get('SKU'),
                    name:headings.get('NAME') || headings.get('DESCRIPTION'),max:headings.get('MAXSTOCK'),
                    barcode:headings.get('BARCODE'),onhand:headings.get('ONHAND') || headings.get('OH'),
                    over:headings.get('OVERSTOCK'),remark:headings.get('REMARK') || headings.get('REMARKS')};
                if (cols.store&&cols.sku&&cols.name&&cols.max) {
                    sheet.columns=Object.fromEntries(Object.entries(cols).filter(([,col])=>col));
                    sheet.header=rowNumber;
                }
                if (rowNumber>=30&&!sheet.header) break;
                continue;
            }
            const store = String(values[sheet.columns.store] ?? '').trim();
            const stock = sku(values[sheet.columns.sku]);
            if (!store || !stock) continue;
            const storeKey = key(store);
            if (!stores.has(storeKey)) stores.set(storeKey,store);
            sheet.rows.set(rowNumber,{store,storeKey,stock,name:values[sheet.columns.name],
                barcode:sku(values[sheet.columns.barcode]),max:quantity(values[sheet.columns.max])});
        }
        if (sheet.rows.size) sheets.push(sheet);
    }
    if (!sheets.length) throw Error('No Max Stock rows found. Check for Store Name, stock_no, name and MAX STOCK.');
    return {zip,sheets,stores};
}

function readBarterRows(rows) {
    const stores = new Map();
    let pending = new Map(), prior = [], footerSeen = false;
    for (const row of rows) {
        const label = key(row[0]), description = key(row[2]);
        if (description==='SITESUBTOTAL') footerSeen = true;
        if (label==='STOCKVALUATIONREPORTBYMFGCODE') {
            const name = String(prior[0] ?? '').trim(), storeKey = key(name);
            if (!footerSeen || !storeKey || !pending.size || stores.has(storeKey)) {
                throw Error('Could not verify a Barter store footer. Check for Site Sub Total, store name, and Stock Valuation Report by MFG Code.');
            }
            stores.set(storeKey,{name,items:pending});
            pending = new Map();
            footerSeen = false;
        } else {
            const stock = sku(row[0]);
            if (stock && description) {
                const records = pending.get(stock) ?? [];
                records.push({barcode:sku(row[1]),onhand:quantity(row[3])});
                pending.set(stock,records);
            }
        }
        prior = row;
    }
    if (!stores.size || pending.size || footerSeen) throw Error('The Barter file contains an incomplete or unidentified store block.');
    return stores;
}

function* readBarterHtml(source) {
    for (const [,row] of source.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
        yield [...row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)]
            .map(([,value])=>decode(value.replace(/<[^>]*>/g,'')).trim());
    }
}

const NOT_OPEN = 'NOT_OPEN';

function indexBarter(stores,links) {
    const mapped = new Map();
    for (const [source,target] of Object.entries(links)) {
        if (!target || target===NOT_OPEN) continue;
        if (mapped.has(target)) throw Error('Choose a different Max Stock store for each Barter store.');
        const store = stores.get(source);
        if (store) mapped.set(target,store.items);
    }
    return mapped;
}

function compare(row,stockByStore) {
    const choices = stockByStore.get(row.storeKey)?.get(row.stock) ?? [];
    const candidates = choices.length>1 ? choices.filter(item=>row.barcode && item.barcode===row.barcode) : choices;
    const onhand = candidates.length===1 ? candidates[0].onhand : null;
    if (onhand===null || row.max===null) return {onhand,over:null,remark:''};
    return {onhand,over:onhand-row.max,
        remark:onhand===row.max?'Matched':onhand<row.max?'Short':'Over'};
}

function outputCell(address,value,formula,style) {
    if (value==null || value==='') return '';
    return typeof value==='number' ? `<c r="${address}"${style!=null ? ` s="${style}"` : ''}>${formula ? `<f>${formula}</f>` : ''}<v>${value}</v></c>`
        : `<c r="${address}" t="inlineStr"><is><t>${escapeXml(value)}</t></is></c>`;
}

async function addSignedDifferenceStyle(workbook) {
    const file = workbook.file('xl/styles.xml');
    if (!file) return null;
    let xml = await file.async('string');
    const formats = '<numFmt numFmtId="';
    const used = [...xml.matchAll(/numFmtId="(\d+)"/g)].map(match=>Number(match[1]));
    const formatId = Math.max(163,...used)+1;
    const format = formats+formatId+'" formatCode="+#,##0.########;-#,##0.########;0"/>';
    if (/<numFmts\b[^>]*\/>/.test(xml)) {
        xml = xml.replace(/<numFmts\b[^>]*\/>/,'<numFmts count="1">'+format+'</numFmts>');
    } else if (xml.includes('</numFmts>')) {
        xml = xml.replace(/(<numFmts\b[^>]*count=")(\d+)"/,(_,prefix,count)=>prefix+(Number(count)+1)+'"')
            .replace('</numFmts>',format+'</numFmts>');
    } else {
        xml = xml.replace(/(<styleSheet\b[^>]*>)/,'$1<numFmts count="1">'+format+'</numFmts>');
    }
    const cellStyles = xml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/);
    if (!cellStyles) return null;
    const styleIndex = [...cellStyles[1].matchAll(/<xf\b/g)].length;
    const style = '<xf numFmtId="'+formatId+'" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>';
    xml = xml.replace(/(<cellXfs\b[^>]*count=")\d+"/,(_,prefix)=>prefix+(styleIndex+1)+'"')
        .replace('</cellXfs>',style+'</cellXfs>');
    workbook.file('xl/styles.xml',xml);
    return styleIndex;
}

async function exportWorkbook(maximum,stockByStore,unopened=new Set()) {
    const output = maximum.zip.clone();
    output.files = {...maximum.zip.files};
    const signedStyle = await addSignedDifferenceStyle(output);
    for (const sheet of maximum.sheets) {
        const cols = {...sheet.columns};
        let right = sheet.right;
        for (const name of ['onhand','over','remark']) cols[name] ||= columnName(++right);
        let xml = await maximum.zip.file(sheet.path).async('string');
        const maxColumn = cols.max;
        const comparisonColumns = [cols.onhand,cols.over,cols.remark];
        const refreshColumns = new Set(comparisonColumns);
        let lastRow = 0;
        xml = xml.replace(/<row\b[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g,row=>{
            const rowIndex = Number(attr(row.split('>')[0],'r'));
            lastRow = Math.max(lastRow,rowIndex);
            const entry = sheet.rows.get(rowIndex);
            if (entry && unopened.has(entry.storeKey)) return '';
            const header = rowIndex===sheet.header;
            if (!entry&&!header) return row;
            const metrics = entry ? compare(entry,stockByStore) : null;
            const additions = header ? ['ONHAND','OVER STOCK','REMARK'] : [metrics.onhand,metrics.over,metrics.remark];
            let start = row.indexOf('>');
            const opening = row.slice(0,start+1).replace(/\s+spans="[^"]*"/,'');
            const cells = [];
            for (const [cell] of cellsOf(row)) {
                const col = attr(cell.split('>')[0],'r').replace(/\d/g,'');
                if (refreshColumns.has(col) || (entry?.edited && col===maxColumn)) continue;
                cells.push([columnNumber(col),cell]);
            }
            if(entry?.edited) cells.push([columnNumber(maxColumn),outputCell(maxColumn+rowIndex,entry.max)]);
            comparisonColumns.forEach((col,i)=>{
                const formula = !header && col===cols.over ? cols.onhand+rowIndex+'-'+maxColumn+rowIndex : '';
                const value = formula && metrics.onhand!=null && entry.max!=null ? metrics.onhand-entry.max : additions[i];
                cells.push([columnNumber(col),outputCell(col+rowIndex,value,formula,formula?signedStyle:null)]);
            });
            return opening+cells.sort((a,b)=>a[0]-b[0]).map(cell=>cell[1]).join('')+'</row>';
        });
        const finalCol = columnName(right);
        xml = xml.replace(/(<dimension\b[^>]*ref=")[^"]+/, '$1A1:'+finalCol+lastRow)
            .replace(/(<autoFilter\b[^>]*ref=")([A-Z]+\d+):[A-Z]+(\d+)"/g,(_,prefix,first,last)=>prefix+first+':'+finalCol+last+'"');
        output.file(sheet.path,xml);
    }
    return output.generateAsync({type:browserWorker?'arraybuffer':'nodebuffer',compression:'DEFLATE',compressionOptions:{level:3}});
}

if (!browserWorker) {
    module.exports = {readMaximum,readBarterRows,readBarterHtml,indexBarter,compare,exportWorkbook};
} else {
    let maximum, valuation = new Map(), links = Object.create(null);
    const unopened = new Set();
    let stockByStore = new Map(), generation = Promise.resolve();

    function refresh() {
        stockByStore = indexBarter(valuation,links);
        const byMax = new Map(Object.entries(links).filter(([,target])=>target && target!==NOT_OPEN).map(([source,target])=>[target,source]));
        return {
            maxMappings:[...maximum?.stores ?? []].sort((a,b)=>a[1].localeCompare(b[1]))
                .map(([id,name])=>({id,name,target:unopened.has(id)?NOT_OPEN:byMax.get(id) || ''})),
            sites:[...maximum?.stores ?? []].sort((a,b)=>a[1].localeCompare(b[1])),
            barter:[...valuation].map(([id,store])=>({id,name:store.name,target:links[id] || '',items:store.items.size})),
            maxRows:maximum?.sheets.reduce((total,sheet)=>total+sheet.rows.size,0) ?? 0,
            mapped:stockByStore.size
        };
    }
    function autoMatch() {
        for (const id of valuation.keys()) {
            if (!(id in links) && !unopened.has(id) && maximum?.stores.has(id) && !Object.values(links).includes(id)) links[id]=id;
        }
    }
    async function action(type,data) {
        if (type==='maximum') {
            maximum = await readMaximum(data.buffer);
            for (const [source,target] of Object.entries(links)) {
                if (target && target!==NOT_OPEN && !maximum.stores.has(target)) delete links[source];
            }
            for (const id of unopened) if (!maximum.stores.has(id)) unopened.delete(id);
            autoMatch();
            return refresh();
        }
        if (type==='valuation') {
            const head = new TextDecoder().decode(data.buffer.slice(0,256));
            let incoming;
            if (/^\s*</.test(head)) {
                incoming = readBarterRows(readBarterHtml(new TextDecoder().decode(data.buffer)));
            } else {
                if (!self.XLSX) importScripts('/nems-overstock-xlsx.js');
                const workbook = self.XLSX.read(data.buffer,{type:'array',raw:true,dense:true});
                const source = workbook.Sheets[workbook.SheetNames[0]];
                incoming = readBarterRows(self.XLSX.utils.sheet_to_json(source,{header:1,raw:true,blankrows:false}));
            }
            const replaced = [...incoming.keys()].filter(id=>valuation.has(id)).length;
            for (const [id,store] of incoming) valuation.set(id,store);
            autoMatch();
            return {...refresh(),added:incoming.size,replaced};
        }
        if (type==='maxLink') {
            const {source,target} = data;
            if (!maximum?.stores.has(source) || (target && target!==NOT_OPEN && !valuation.has(target))) {
                throw Error('Invalid store mapping.');
            }
            if (target && target!==NOT_OPEN && links[target] && links[target]!==source) {
                throw Error('This Barter store is already assigned to another Max Stock store. Clear that mapping first.');
            }
            const next = {...links};
            for (const [barter,max] of Object.entries(next)) {
                if (max===source) next[barter]='';
            }
            if (target===NOT_OPEN) unopened.add(source);
            else {
                unopened.delete(source);
                if (target) next[target]=source;
            }
            links = Object.assign(Object.create(null),next);
            return refresh();
        }
        if (type==='page') {
            const records = [], limit=50;
            let total = 0;
            const term = data.search.trim().toUpperCase();
            for (const [sheetIndex,sheet] of (maximum?.sheets ?? []).entries()) {
                for (const [rowIndex,row] of sheet.rows) {
                    if (unopened.has(row.storeKey)) continue;
                    if (data.store && row.storeKey!==data.store) continue;
                    if (term && !`${row.stock} ${row.name} ${row.store}`.toUpperCase().includes(term)) continue;
                    if (total>=data.offset && records.length<limit) records.push({...row,...compare(row,stockByStore),sheetIndex,rowIndex});
                    total++;
                }
            }
            return {records,total,limit};
        }
        if (type==='edit') {
            const row = maximum?.sheets[data.sheetIndex]?.rows.get(data.rowIndex);
            const max = quantity(data.value);
            if (!row || max===null || max<0) throw Error('Enter a valid Max Stock quantity of zero or more.');
            row.max=max;
            row.edited=true;
            return compare(row,stockByStore);
        }
        if (type==='download') {
            if (!maximum) throw Error('Import the Max Stock workbook first.');
            return exportWorkbook(maximum,stockByStore,unopened);
        }
        throw Error('Unknown stock comparison action.');
    }
    self.onmessage = ({data:{id,type,data}})=>{
        generation = generation.then(async()=>{
            try {
                const result = await action(type,data);
                self.postMessage({id,result},result instanceof ArrayBuffer?[result]:[]);
            } catch (error) { self.postMessage({id,error:error.message}); }
        });
    };
}
