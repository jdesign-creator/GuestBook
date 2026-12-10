const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const jwt = require("jsonwebtoken");

const {OAuth2Client} = require("google-auth-library");

const oauthClient = new OAuth2Client(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET
);

oauthClient.setCredentials({
  refresh_token: process.env.GOOGLE_REFRESH_TOKEN
});

const admin = require("firebase-admin");
const { getFirestore } = require("firebase-admin/firestore");

const app = express();
app.use(helmet({crossOriginResourcePolicy:{policy:"cross-origin"}}));
app.use(cors({origin: process.env.ALLOWED_ORIGIN, methods:["GET","POST","PUT","DELETE","OPTIONS"], allowedHeaders:["Content-Type","Authorization","Content-Range"]}));
app.use(express.json({limit:"1mb"}));

const required=["GOOGLE_DRIVE_FOLDER_ID","ADMIN_PASSWORD","JWT_SECRET","EVENT_START","EVENT_END","ALLOWED_ORIGIN"];
for(const k of required) if(!process.env[k]) console.warn("Missing env:",k);
if(!admin.apps.length) admin.initializeApp();
const db = getFirestore(admin.app(), "weddingdb");

const MAX_VIDEO=Number(process.env.MAX_VIDEO_BYTES||524288000);
const CHUNK_LIMIT=9*1024*1024;

function eventOpen(){const now=Date.now();return now>=Date.parse(process.env.EVENT_START)&&now<=Date.parse(process.env.EVENT_END)}
function requireEvent(req,res,next){if(!eventOpen())return res.status(403).json({error:"Uploads and comments are closed outside the event window."});next()}
function requireAdmin(req,res,next){try{const h=req.headers.authorization||"";const token=h.replace(/^Bearer /,"");req.admin=jwt.verify(token,process.env.JWT_SECRET);next()}catch{return res.status(401).json({error:"Admin login required."})}}

async function accessToken() {
  const {token} = await oauthClient.getAccessToken();

  if (!token) {
    throw new Error("Unable to obtain Google Drive access token");
  }

  return token;
}

async function driveFetch(url,options={}){const token=await accessToken();return fetch(url,{...options,headers:{Authorization:"Bearer "+token,...(options.headers||{})}})}
const uploads=db.collection("uploads"), media=db.collection("media"), comments=db.collection("comments"), settings=db.collection("settings");

app.get("/api/config",async(req,res)=>{const s=await settings.doc("event").get();const frameId=s.exists?s.data().frameId:null;res.json({eventOpen:eventOpen(),frameUrl:frameId?`/api/frame`:null})});

app.post("/api/admin/login",(req,res)=>{if(req.body.password!==process.env.ADMIN_PASSWORD)return res.status(401).json({error:"Incorrect password."});res.json({token:jwt.sign({role:"admin"},process.env.JWT_SECRET,{expiresIn:"12h"})})});

app.post("/api/uploads/init",async(req,res,next)=>{
  if(req.body?.kind==="frame") return requireAdmin(req,res,next);
  return requireEvent(req,res,next);
},async(req,res)=>{
  try{
    const {name,mimeType,size,kind}=req.body||{};
    if(!name||!mimeType||!Number.isFinite(size)||size<=0)return res.status(400).json({error:"Invalid upload details."});
    if(!["photo","framed-photo","video","frame"].includes(kind))return res.status(400).json({error:"Unsupported media type."});
    if(kind==="video"&&size>MAX_VIDEO)return res.status(413).json({error:"Video exceeds 500 MB."});
    if(kind==="frame"&&!/^image\/png$/i.test(mimeType))return res.status(400).json({error:"Frame must be PNG."});
    if(kind==="video"&&!mimeType.startsWith("video/"))return res.status(400).json({error:"Invalid video type."});
    if(["photo","framed-photo"].includes(kind)&&!mimeType.startsWith("image/"))return res.status(400).json({error:"Invalid image type."});
    const metadata={name:name.replace(/[\\/:*?"<>|]/g,"_").slice(0,180),mimeType,parents:[process.env.GOOGLE_DRIVE_FOLDER_ID],description:`Event Photo Cloud upload; kind=${kind}`};
    const init=await driveFetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType",{method:"POST",headers:{"Content-Type":"application/json","X-Upload-Content-Type":mimeType,"X-Upload-Content-Length":String(size)},body:JSON.stringify(metadata)});
    if(!init.ok)throw Error("Drive upload initialization failed: "+await init.text());
    const sessionUrl=init.headers.get("location");if(!sessionUrl)throw Error("Drive did not return a resumable session.");
    const doc=await uploads.add({sessionUrl,name:metadata.name,mimeType,size,kind,createdAt:admin.firestore.FieldValue.serverTimestamp(),status:"uploading"});
    res.json({uploadId:doc.id});
  }catch(e){console.error(e);res.status(500).json({error:e.message})}
});

app.put("/api/uploads/:id/chunk",express.raw({type:"application/octet-stream",limit:"10mb"}),async(req,res,next)=>{
  try { const s=await uploads.doc(req.params.id).get(); if(!s.exists)return res.status(404).json({error:"Upload session not found."}); if(s.data().kind==="frame") return requireAdmin(req,res,next); return requireEvent(req,res,next); } catch(e){return res.status(500).json({error:e.message})}
},async(req,res)=>{
  try{
    if(!req.body||!Buffer.isBuffer(req.body)||req.body.length>CHUNK_LIMIT)return res.status(413).json({error:"Chunk too large."});
    const ref=uploads.doc(req.params.id), snap=await ref.get();if(!snap.exists)return res.status(404).json({error:"Upload session not found."});
    const u=snap.data();if(u.status!=="uploading")return res.status(409).json({error:"Upload is not active."});
    const range=req.headers["content-range"];if(!range)return res.status(400).json({error:"Missing Content-Range."});
    const r=await driveFetch(u.sessionUrl,{method:"PUT",headers:{"Content-Type":"application/octet-stream","Content-Range":range},body:req.body});
    const body=await r.text();
    if(r.status===308)return res.json({complete:false});
    if(!r.ok)return res.status(r.status).json({error:"Drive rejected upload chunk: "+body.slice(0,500)});
    const driveFile=JSON.parse(body);
    await ref.update({status:"complete",driveFileId:driveFile.id,completedAt:admin.firestore.FieldValue.serverTimestamp()});
    const item={driveFileId:driveFile.id,name:u.name,mimeType:u.mimeType,kind:u.kind,createdAt:admin.firestore.FieldValue.serverTimestamp()};
    const mediaDoc=await media.add(item);
    await ref.update({mediaId:mediaDoc.id});
    res.json({complete:true});
  }catch(e){console.error(e);res.status(500).json({error:e.message})}
});

app.post("/api/uploads/:id/complete",async(req,res,next)=>{
  try { const s=await uploads.doc(req.params.id).get(); if(!s.exists)return res.status(404).json({error:"Upload not found."}); if(s.data().kind==="frame") return requireAdmin(req,res,next); return requireEvent(req,res,next); } catch(e){return res.status(500).json({error:e.message})}
},async(req,res)=>{
  const snap=await uploads.doc(req.params.id).get();if(!snap.exists)return res.status(404).json({error:"Upload not found."});
  if(snap.data().status!=="complete")return res.status(409).json({error:"Upload has not completed in Drive yet."});
  res.json({ok:true});
});

app.post("/api/admin/frame",requireAdmin,async(req,res)=>{
  const q=await media.where("kind","==","frame").orderBy("createdAt","desc").limit(1).get();
  if(q.empty)return res.status(404).json({error:"Upload a PNG frame first."});
  const d=q.docs[0];await settings.doc("event").set({frameId:d.data().driveFileId,updatedAt:admin.firestore.FieldValue.serverTimestamp()},{merge:true});res.json({ok:true});
});

app.get("/api/frame",async(req,res)=>{
  const s=await settings.doc("event").get();if(!s.exists||!s.data().frameId)return res.sendStatus(404);
  const r=await driveFetch(`https://www.googleapis.com/drive/v3/files/${s.data().frameId}?alt=media`);
  if(!r.ok)return res.sendStatus(502);res.set("Content-Type","image/png");res.set("Cache-Control","no-store");require("node:stream").Readable.fromWeb(r.body).pipe(res);
});

app.post("/api/comments",requireEvent,async(req,res)=>{
  const name=String(req.body.name||"Guest").slice(0,40),message=String(req.body.message||"").trim().slice(0,300);
  if(!message)return res.status(400).json({error:"Comment cannot be empty."});
  const ref=await comments.add({name,message,approved:true,createdAt:admin.firestore.FieldValue.serverTimestamp()});res.json({id:ref.id});
});
app.get("/api/admin/comments",requireAdmin,async(req,res)=>{
  const q=await comments.orderBy("createdAt","desc").limit(200).get();res.json({comments:q.docs.map(d=>({id:d.id,...d.data()}))});
});
app.delete("/api/admin/comments/:id",requireAdmin,async(req,res)=>{await comments.doc(req.params.id).delete();res.json({ok:true})});

// Admin media gallery: list uploaded media and allow display/featured controls.
app.get("/api/admin/media",requireAdmin,async(req,res)=>{
  const q=await media.where("kind","in",["photo","framed-photo","video"]).orderBy("createdAt","desc").limit(200).get();
  res.json({media:q.docs.map(d=>{const x=d.data();return {id:d.id,name:x.name||"Guest upload",mimeType:x.mimeType,kind:x.kind,showLive:x.showLive!==false,featured:x.featured===true,createdAt:x.createdAt||null}})});
});
app.patch("/api/admin/media/:id",requireAdmin,async(req,res)=>{
  const ref=media.doc(req.params.id), snap=await ref.get();
  if(!snap.exists)return res.status(404).json({error:"Media not found."});
  const x=snap.data();if(!["photo","framed-photo","video"].includes(x.kind))return res.status(400).json({error:"Unsupported media type."});
  const update={};
  if(typeof req.body.showLive==="boolean")update.showLive=req.body.showLive;
  if(typeof req.body.featured==="boolean")update.featured=req.body.featured;
  if(!Object.keys(update).length)return res.status(400).json({error:"Provide showLive or featured as a boolean."});
  await ref.update(update);res.json({ok:true,...update});
});
app.get("/api/live",requireAdmin,async(req,res)=>{
  const [m,c]=await Promise.all([media.where("kind","in",["photo","framed-photo","video"]).orderBy("createdAt","desc").limit(200).get(),comments.where("approved","==",true).orderBy("createdAt","desc").limit(30).get()]);
  const visible=m.docs.filter(d=>d.data().showLive!==false).sort((a,b)=>Number(b.data().featured===true)-Number(a.data().featured===true));
  res.json({media:visible.map(d=>({id:d.id,mimeType:d.data().mimeType,kind:d.data().kind})),comments:c.docs.map(d=>({id:d.id,name:d.data().name,message:d.data().message}))});
});
app.get("/api/media/:id",requireAdmin,async(req,res)=>{
  try{const d=await media.doc(req.params.id).get();if(!d.exists)return res.sendStatus(404);const x=d.data();if(!["photo","framed-photo","video"].includes(x.kind))return res.sendStatus(404);
    const r=await driveFetch(`https://www.googleapis.com/drive/v3/files/${x.driveFileId}?alt=media`);if(!r.ok)return res.sendStatus(502);
    res.set("Content-Type",x.mimeType);res.set("Cache-Control","no-store");require("node:stream").Readable.fromWeb(r.body).pipe(res);
  }catch(e){console.error(e);res.sendStatus(500)}
});
app.get("/health",(req,res)=>res.json({ok:true}));
const port=process.env.PORT||8080;app.listen(port,()=>console.log("Event Photo Cloud API listening on",port));
