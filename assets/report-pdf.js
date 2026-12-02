/* Vector A4 Stock Inspection PDF. Thai Sarabun is embedded by pdfmake. */
(function(){
'use strict';
const GREEN='#16803c',DARK='#173c29',MUTED='#728077',BORDER='#dce6df';
const str=(x)=>x==null||x===''?'—':String(x);
const pct=(n,total)=>total?((Number(n)||0)*100/total).toFixed(1)+'%':'0.0%';
const safeFile=(s)=>String(s||'job').replace(/[^A-Za-z0-9_-]/g,'_');
let libraryPromise;
function script(src){
 return new Promise((resolve,reject)=>{
  const tag=document.createElement('script');tag.src=src;tag.async=true;
  tag.onload=resolve;tag.onerror=()=>reject(Error('โหลดเครื่องมือสร้าง PDF ไม่ได้'));
  document.head.appendChild(tag);
 });
}
async function ready(){
 if(typeof window.pdfMake==='object'&&typeof window.pdfMake.createPdf==='function')return window.pdfMake;
 if(!libraryPromise)libraryPromise=(async()=>{
  await script('https://cdn.jsdelivr.net/npm/pdfmake@0.2.20/build/pdfmake.min.js');
  if(!window.pdfMake?.createPdf)throw Error('ไม่สามารถเริ่มตัวสร้าง PDF ได้');
  return window.pdfMake;
 })().catch(e=>{libraryPromise=null;throw e});
 return libraryPromise;
}
async function asDataUrl(url){
 if(!url)return null;
 if(String(url).startsWith('data:image/'))return url;
 const res=await fetch(url,{mode:'cors',cache:'no-store'});
 if(!res.ok)throw Error('เปิดรูปภาพไม่ได้ (HTTP '+res.status+')');
 const blob=await res.blob();
 if(!blob.type.startsWith('image/'))throw Error('ข้อมูลที่ได้รับไม่ใช่รูปภาพ');
 return new Promise((resolve,reject)=>{
  const reader=new FileReader();reader.onload=()=>resolve(reader.result);
  reader.onerror=()=>reject(Error('อ่านรูปภาพไม่สำเร็จ'));reader.readAsDataURL(blob);
 });
}
function section(number,title){
 // Number-free, left-aligned report section with a light bottom rule.
 return {stack:[
  {text:title,bold:true,color:DARK,fontSize:10.5,margin:[0,0,0,5]},
  {canvas:[{type:'line',x1:0,y1:0,x2:535,y2:0,lineColor:BORDER,lineWidth:.7}]}
 ],margin:[0,8,0,7]};
}
function info(label,value){
 return {stack:[{text:label,fontSize:7.5,color:MUTED,margin:[0,0,0,2]},
 {text:str(value),fontSize:9,bold:true,color:DARK}],margin:[0,0,0,6]};
}
function locationInfo(value){
 return {stack:[{columns:[{width:9,svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#087e8b" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0z"/><circle cx="12" cy="10" r="3"/></svg>',fit:[9,9]},{width:'*',text:'Checking Location',fontSize:8.5,color:'#087e8b',bold:true}],columnGap:3,margin:[0,0,0,2]},{text:str(value),fontSize:9,bold:true,color:'#087e8b'}],margin:[0,0,0,6]};
}
function metric(label,value,sub,color){
 return {stack:[{text:label,fontSize:8,color:MUTED,alignment:'center'},
 {text:str(value),fontSize:13,bold:true,color:color||DARK,alignment:'center',margin:[0,1,0,1]},
 {text:str(sub),fontSize:7.5,color:MUTED,alignment:'center'}],fillColor:'#f5faf6',margin:[2,4,2,4]};
}
function imageCell(label,image){
 // Border, pale header, and a fixed image area match the website preview.
 const picture=image?{image,fit:[126,92],alignment:'center',margin:[0,5,0,1]}:
  {text:'ไม่มีรูปอ้างอิง',fontSize:8,color:MUTED,alignment:'center',margin:[0,32,0,0]};
 return {table:{widths:['*'],body:[
  [{text:label,bold:true,fontSize:8,color:label.startsWith('NG')?'#b42333':GREEN,fillColor:label.startsWith('NG')?'#fde8e7':'#e4f4e8',margin:[6,4,3,3]}],
  [{stack:[picture,{text:' ',fontSize:1,margin:[0,0,0,0]}],fillColor:'#fbfdfb',margin:[3,0,3,4]}]
 ]},layout:{hLineColor:()=>BORDER,vLineColor:()=>BORDER,
  paddingLeft:()=>0,paddingRight:()=>0,paddingTop:()=>0,paddingBottom:()=>0}};
}
function bodyCell(value,options={}){
 return {
  text:str(value),fontSize:options.fontSize||7.5,color:options.color||DARK,
  bold:Boolean(options.bold),alignment:options.align||'left',
  noWrap:Boolean(options.noWrap),margin:[0,1,0,1],
  characterSpacing:0
 };
}
function cleanResult(v){return v==='NG'?'NG':v==='OK'?'OK':v==='NA'?'NA':str(v)}
function resultCell(value){
 return {...bodyCell(cleanResult(value),{
  align:'center',color:value==='NG'?'#b42333':value==='OK'?GREEN:DARK,
  bold:value==='NG'||value==='OK',noWrap:true,fontSize:8
 }),...(value==='NG'?{fillColor:'#fde8e7'}:value==='OK'?{fillColor:'#e4f4e8'}:{})};
}
function tableRows(data){
 const head=['#','Date (วันที่)','Model','Serial Number','1','2','3','4','Result'];
 const aligned=new Set([0,4,5,6,7,8]);
 const header=head.map((label,i)=>({
  text:label,fontSize:7.3,bold:true,color:'#255b39',
  fillColor:'#eaf4ee',alignment:aligned.has(i)?'center':'left',
  noWrap:true,margin:[0,2,0,2]
 }));
 return [header,...data.rows.map((record,index)=>[
  bodyCell(index+1,{align:'center',bold:true,fontSize:8,noWrap:true}),
  bodyCell(record.date,{fontSize:7.5,noWrap:true}),
  bodyCell(record.model,{fontSize:7.5}),
  bodyCell(record.serial,{fontSize:7.6,bold:true}),
  ...[0,1,2,3].map(i=>bodyCell(cleanResult(record.results?.[i]),{align:'center',color:DARK,noWrap:true,fontSize:8})),
  bodyCell(record.overall,{align:'center',noWrap:true,fontSize:8})
 ])];
}
function wrapCriteria(value){
 const strValue=str(value);
 // Explicit safe wrapping for Thai strings in narrow PDF cells.
 return strValue.split(/\r?\n/).map(line=>{
  if(!line)return '';
  const pieces=typeof Intl.Segmenter==='function'?[...new Intl.Segmenter('th',{granularity:'word'}).segment(line)].map(x=>x.segment):Array.from(line);
  let out=[],row='';
  for(const piece of pieces){
   const units=Array.from(piece);
   if(units.length>36){if(row)out.push(row);row='';for(let i=0;i<units.length;i+=36)out.push(units.slice(i,i+36).join(''));continue;}
   if(row&&Array.from(row+piece).length>36){out.push(row.trimEnd());row=piece.trimStart();}else row+=piece;
  }
  if(row)out.push(row);return out.join('\n');
 }).join('\n');
}
async function download(data){
 const pdf=await ready();
 // pdfmake accepts public TTF font URLs and embeds those TTF bytes in the output.
 const base='https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/sarabun/';
 pdf.addFonts({Sarabun:{
  normal:base+'Sarabun-Regular.ttf',bold:base+'Sarabun-Bold.ttf',
  italics:base+'Sarabun-Italic.ttf',bolditalics:base+'Sarabun-BoldItalic.ttf'
 }});
 const images=await Promise.allSettled([asDataUrl(data.logo),asDataUrl(data.okPhoto),asDataUrl(data.ngPhoto)]);
 const [logo,okPhoto,ngPhoto]=images.map(v=>v.status==='fulfilled'?v.value:null);
 const photoErrors=[];
 if(data.okPhoto&&!okPhoto)photoErrors.push('OK');
 if(data.ngPhoto&&!ngPhoto)photoErrors.push('NG');
 if(photoErrors.length)throw Error('ยังดึงรูป '+photoErrors.join('/')+' ไม่สำเร็จ กรุณาลองดาวน์โหลดอีกครั้ง');
 const total=Number(data.total)||0;
 const detailCols=[
  {width:'*',stack:[info('Product',data.product),info('Model',data.model)]},
  {width:'*',stack:[info('Checking Date / วันที่ตรวจสอบ',data.date),info('DocNo2',data.docNo2)]},
  {width:83,stack:[{text:'INSPECTION',fontSize:8,color:MUTED,alignment:'right'},{text:[{text:String(total),fontSize:20,bold:true,color:GREEN},{text:' UNITS',fontSize:8,color:MUTED}],alignment:'right'}]}
 ];
 const content=[
  {columns:[logo?{image:logo,width:90}:{text:'KUBOTA',bold:true,fontSize:21,color:'#00a58e'},
   {width:'*',stack:[{text:'QUALITY ASSURANCE / STOCK INSPECTION',alignment:'right',bold:true,color:GREEN,fontSize:7,margin:[0,0,0,3]},
    {columns:[{width:'*',text:''},{width:224,table:{widths:['*','*','*','*','*'],heights:[18,9],dontBreakRows:true,body:[
     Array.from({length:5},()=>({text:' ',fontSize:6})),
     ["Dept MGR","Asst MGR","Engineer","Foreman","Inspector"].map(role=>({text:role,fontSize:6.5,alignment:'center',noWrap:true}))
    ]},layout:{hLineColor:()=> '#738078',vLineColor:()=> '#738078',hLineWidth:()=>.5,vLineWidth:()=>.5,paddingLeft:()=>1,paddingRight:()=>1,paddingTop:()=>1,paddingBottom:()=>1}}]}]}],
   margin:[0,0,0,8]},
  {columns:[
   {width:'*',stack:[{text:'Confirm Tractor in Stock Report',bold:true,fontSize:16,color:DARK},
    {text:'รายงานสรุปผลการตรวจสต็อก · STOCK INSPECTION SUMMARY',fontSize:8.5,color:MUTED,margin:[0,3,0,0]}]}
  ],margin:[0,0,0,6]},
  {canvas:[{type:'line',x1:0,y1:0,x2:535,y2:0,lineColor:GREEN,lineWidth:1.5}]},
  {text:[{text:'ปัญหา  ',bold:true},{text:str(data.title),bold:true}],fontSize:10,color:DARK,margin:[0,4,0,4]},
  {canvas:[{type:'line',x1:0,y1:0,x2:535,y2:0,lineColor:BORDER,lineWidth:.6}],margin:[0,0,0,5]},
  {columns:detailCols,columnGap:12},
  section('02','รูปตัวอย่างและวิธีการตรวจสอบ'),
  {columns:[
   {width:135,...imageCell('OK REFERENCE',okPhoto)},
   {width:135,...imageCell('NG REFERENCE',ngPhoto)},
   {width:'*',table:{widths:['*'],body:[[{text:'Acceptance Criteria / เกณฑ์การตรวจสอบ',bold:true,fontSize:7,color:DARK,fillColor:'#e7efe9'}],...((data.criteriaItems||[]).length?data.criteriaItems.map(c=>[{stack:[{text:'Result '+c.slot,bold:true,fontSize:7,color:DARK},{text:wrapCriteria(c.label),fontSize:7,lineHeight:1,color:'#273f31'}]}]):[[{text:wrapCriteria(data.criteria),fontSize:7}]])]},layout:{hLineWidth:()=>.45,vLineWidth:()=>.45,hLineColor:()=>BORDER,vLineColor:()=>BORDER,paddingLeft:()=>4,paddingRight:()=>4,paddingTop:()=>2,paddingBottom:()=>2}}
  ],columnGap:9,margin:[0,0,0,3]},
  {columns:[
   {width:'*',stack:[
    {text:'Checking Method',fontSize:9,bold:true,color:DARK,margin:[0,0,0,2]},
    {text:str(data.method),fontSize:9,color:DARK}
   ]}
  ],columnGap:10,margin:[0,5,0,1]},
  section('03','ผลการตรวจสต็อก'),
  {columns:[{width:83,stack:[{svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32"><ellipse cx="16" cy="26" rx="14" ry="5" fill="#25bb73"/><path fill="#ed241b" d="M16 0a10.5 10.5 0 0 0-10.5 10.5C5.5 16 11 23 15 28a1.3 1.3 0 0 0 2 0c4-5 9.5-12 9.5-17.5A10.5 10.5 0 0 0 16 0z"/><circle cx="16" cy="10" r="4.2" fill="white"/></svg>',width:27,alignment:'center'},{text:'Checking Location',fontSize:7.5,bold:true,color:MUTED,alignment:'center'},{text:str(data.location),fontSize:10,bold:true,color:DARK,alignment:'center',margin:[0,2,0,5]},
  ...['S','A'].flatMap(c=>{const selected=data.controlLevel===c, color=selected?(c==='S'?'#c62828':'#16803c'):'#e5e7eb', ink=selected?'#ffffff':'#9ca3af';return [
   {svg:'<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="15" fill="'+color+'"/><text x="16" y="23" text-anchor="middle" font-size="21" font-weight="bold" fill="'+ink+'">'+c+'</text></svg>',width:32,alignment:'center'},
   {text:'Control '+c,fontSize:8,bold:selected,color:selected?color:'#9ca3af',alignment:'center',margin:[0,2,0,5]}
  ]}),
  {svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32"><path d="M4 2h18v25H4z" fill="#f5f5f5" stroke="#263238" stroke-width="1.5"/><path d="M8 8h10M8 13h10M8 18h8" stroke="#263238" stroke-width="1.5"/><circle cx="21" cy="16" r="8" fill="#d8eff5" stroke="#263238" stroke-width="2"/><path d="m17 16 3 3 5-5M27 22l4 7" fill="none" stroke="#263238" stroke-width="2.5" stroke-linecap="round"/></svg>',width:23,alignment:'center',margin:[0,3,0,2]},{text:'Type of Problem',bold:true,fontSize:7.5,color:MUTED,alignment:'center',margin:[0,1,0,2]},{text:wrapCriteria(data.problemType),bold:true,fontSize:10,color:DARK,alignment:'center'}]},{width:'*',stack:[
  {table:{headerRows:1,dontBreakRows:true,keepWithHeaderRows:1,
   widths:[12,53,40,'*',16,16,16,16,24],body:tableRows(data)},
   layout:{
    hLineColor:()=>BORDER,vLineColor:()=>BORDER,
    hLineWidth:()=>0.55,vLineWidth:()=>0.55,
    paddingLeft:()=>2,paddingRight:()=>2,
    paddingTop:()=>2,paddingBottom:()=>2
   }},
  {text:'แสดง '+data.rows.length+' จาก '+total+' คัน · ยอดรวมคำนวณจากข้อมูลรถทั้งหมด',fontSize:7.5,color:MUTED,margin:[0,4,0,5]},
  {columns:(data.criterionCounts||[]).flatMap((pair,i)=>pair.map((n,j)=>({width:'*',stack:[{text:'R'+(i+1)+' '+(j?'NG':'OK'),fontSize:6,alignment:'center'},{text:String(n),fontSize:10,bold:true,color:j?'#b42333':GREEN,alignment:'center'}]}))),margin:[0,2,0,4]},
  {table:{widths:['*','*','*','*','*'],body:[[
   {stack:[{text:'TOTAL',fontSize:8,color:MUTED,alignment:'center'},
           {text:String(total),fontSize:13,bold:true,color:DARK,alignment:'center'},
           {text:'Units',fontSize:7,color:MUTED,alignment:'center'}],fillColor:'#f8fbf9'},
   {stack:[{text:'OK',fontSize:8,color:MUTED,alignment:'center'},
           {text:String(data.ok),fontSize:13,bold:true,color:GREEN,alignment:'center'},
           {text:pct(data.ok,total),fontSize:7,color:GREEN,alignment:'center'}],fillColor:'#e4f4e8'},
   {stack:[{text:'NG',fontSize:8,color:MUTED,alignment:'center'},
           {text:String(data.ng),fontSize:13,bold:true,color:'#bd2433',alignment:'center'},
           {text:pct(data.ng,total),fontSize:7,color:'#b42333',alignment:'center'}],fillColor:'#fde8e7'},
   {stack:[{text:'% OK',fontSize:8,color:MUTED,alignment:'center'},{text:pct(data.ok,total),fontSize:14,bold:true,color:GREEN,alignment:'center'}],fillColor:'#e4f4e8'},
   {stack:[{text:'% NG',fontSize:8,color:MUTED,alignment:'center'},
           {text:pct(data.ng,total),fontSize:13,bold:true,color:'#bd2433',alignment:'center'},
           {text:'NG / Total',fontSize:7,color:'#b42333',alignment:'center'}],fillColor:'#fde8e7'}
  ]]},layout:{hLineColor:()=>BORDER,vLineColor:()=>BORDER,
       paddingLeft:()=>3,paddingRight:()=>3,paddingTop:()=>3,paddingBottom:()=>3}},
  {text:'สรุปผลตรวจ '+total+' คัน · OK '+data.ok+' คัน · NG '+data.ng+' คัน ('+pct(data.ng,total)+')'+
   (data.pending?' · อยู่ระหว่างตรวจ '+data.pending+' คัน':''),fontSize:8,color:DARK,margin:[0,6,0,6]},
  ]}],columnGap:7},
  {columns:[
   {width:'*',stack:[{text:'Inspector / ผู้ตรวจสอบ',fontSize:8,bold:true,color:DARK},{text:str(data.inspector),bold:true,fontSize:9,margin:[0,3,0,0]}]},
   {width:'*',stack:[{text:'Report Generated / วันที่ออกรายงาน',fontSize:8,color:MUTED},{text:str(data.generated),bold:true,fontSize:9}]}
  ],margin:[0,1,0,3]}
 ];
 const definition={
  pageSize:'A4',pageMargins:[30,25,30,25],
  defaultStyle:{font:'Sarabun',fontSize:8.5,lineHeight:1.0,color:DARK},
  content,footer:(page,pages)=>({columns:[
   {text:'KUBOTA · STOCK INSPECTION',fontSize:7,color:MUTED},
   {text:page+'/'+pages,alignment:'right',fontSize:7,color:MUTED}
  ],margin:[30,0,30,0]})
 };
 const filename='Stock_Inspection_'+safeFile(data.id)+'.pdf';
 await new Promise((resolve,reject)=>{
  try{
   pdf.createPdf(definition).getBlob(blob=>{
    if(!blob||!blob.size){reject(Error('ไม่สามารถสร้างไฟล์ PDF ได้'));return}
    const url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),60000);resolve();
   });
  }catch(error){reject(error)}
 });
 return filename;
}
window.StockReportPdf=Object.freeze({download});
})();