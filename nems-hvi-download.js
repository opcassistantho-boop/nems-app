'use strict';

const XLSX = require('xlsx');

function display(value,column) {
    if (value==null) return '';
    return column==='Variance value (PHP)'
        ? value.toLocaleString('en-PH',{minimumFractionDigits:2,maximumFractionDigits:2})
        : String(value);
}

function color(value,column) {
    if (column==='Variance'||column==='Variance value (PHP)') {
        if (value<0) return 'B91C1C';
        if (value>0) return '1D4ED8';
    }
    return '202020';
}

function pdf(sheets,{store,day,title}) {
    const PDFDocument = require('pdfkit');
    return new Promise((resolve,reject)=>{
        const doc = new PDFDocument({autoFirstPage:false,size:'A4',layout:'landscape',margin:32});
        const chunks = [];
        doc.on('data',chunk=>chunks.push(chunk));
        doc.on('error',reject);
        doc.on('end',()=>resolve(Buffer.concat(chunks)));
        for (const sheet of sheets) {
            const width = 777;
            const weights = sheet.heading.map((_,index)=>index===2?3:1);
            const totalWeight = weights.reduce((sum,value)=>sum+value,0);
            const widths = weights.map(weight=>width*weight/totalWeight);
            let y;
            function row(values,heading=false) {
                doc.font(heading?'Helvetica-Bold':'Helvetica').fontSize(9);
                const lines = sheet.heading.map((column,index)=>display(values[index],heading?'':column));
                const height = Math.max(...lines.map((line,index)=>doc.heightOfString(line,{width:widths[index]-8})))+8;
                if (!heading && y+height>doc.page.height-32) page();
                let x = 32;
                for (const [index,line] of lines.entries()) {
                    doc.fillColor('#'+color(values[index],heading?'':sheet.heading[index]))
                        .text(line,x+4,y+4,{width:widths[index]-8});
                    x += widths[index];
                }
                y += height;
                doc.moveTo(32,y).lineTo(32+width,y).strokeColor('#D9DFE9').stroke();
            }
            function page() {
                doc.addPage();
                doc.fillColor('#202020').font('Helvetica-Bold').fontSize(15).text('Daily High-Value Inventory');
                doc.font('Helvetica').fontSize(10).text(title+' | '+store+' | '+day+' | '+sheet.name);
                y = doc.y+8;
                row(sheet.heading,true);
            }
            page();
            for (const values of sheet.data) row(values);
        }
        doc.end();
    });
}

async function word(sheets,{store,day,title}) {
    const {Document, HeadingLevel, PageOrientation, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType} = require('docx');
    const sections = sheets.map(sheet=>({
        properties:{page:{size:{orientation:PageOrientation.LANDSCAPE}}},
        children:[
            new Paragraph({text:'Daily High-Value Inventory',heading:HeadingLevel.HEADING_1}),
            new Paragraph(title+' | '+store+' | '+day+' | '+sheet.name),
            new Table({width:{size:100,type:WidthType.PERCENTAGE},rows:
                [sheet.heading,...sheet.data].map((values,row)=>new TableRow({tableHeader:row===0,
                    children:sheet.heading.map((column,index)=>new TableCell({
                        children:[new Paragraph({children:[new TextRun({
                            text:display(values[index],row?column:''),color:color(values[index],row?column:''),
                            bold:row===0,size:18
                        })]})]
                    }))
                }))
            })
        ]
    }));
    return Packer.toBuffer(new Document({sections}));
}

async function build(format,sheets,metadata) {
    if (format==='pdf') return {buffer:await pdf(sheets,metadata),contentType:'application/pdf'};
    if (format==='docx') return {buffer:await word(sheets,metadata),
        contentType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'};
    const workbook = XLSX.utils.book_new();
    for (const sheet of sheets) {
        const worksheet = XLSX.utils.aoa_to_sheet([sheet.heading,...sheet.data]);
        if (!sheet.template) for (const [index,values] of sheet.data.entries()) {
            for (const [column,numberFormat] of [[6,'[Blue]0;[Red]-0;0'],[7,'[Blue]#,##0.00;[Red]-#,##0.00;0.00']]) {
                if (values[column]==null) continue;
                worksheet[XLSX.utils.encode_cell({r:index+1,c:column})].z = numberFormat;
            }
        }
        XLSX.utils.book_append_sheet(workbook,worksheet,sheet.name);
    }
    return {buffer:XLSX.write(workbook,{type:'buffer',bookType:'xlsx'}),
        contentType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
}

module.exports = {build};
