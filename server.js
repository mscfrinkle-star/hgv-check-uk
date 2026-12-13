import express from "express";
import dotenv from "dotenv";
import path from "path";
import {fileURLToPath} from "url";
import {S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand} from "@aws-sdk/client-s3";
import {createClient} from "@supabase/supabase-js";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

dotenv.config(); const app=express(),dir=path.dirname(fileURLToPath(import.meta.url)); app.use(express.json());app.get("/",(q,s)=>s.sendFile(path.join(dir,"index.html")));
app.get("/vtg-reader.html",(q,s)=>s.sendFile(path.join(dir,"vtg-reader.html")));
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);
const r2 = new S3Client({
  region: "auto",
  endpoint: process.env.R2_ENDPOINT,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY
  }
});
app.get("/api/r2-test", async (q, s) => {
  try {
    await r2.send(new PutObjectCommand({
      Bucket: process.env.R2_BUCKET_NAME,
      Key: "connection-test.txt",
      Body: "HGV Check UK R2 connection successful",
      ContentType: "text/plain"
    }));

    s.json({ok:true, message:"Cloudflare R2 connection successful"});
  } catch (e) {
    console.error("R2 test failed:", e);
    s.status(500).json({ok:false, message:"R2 connection failed"});
  }
});
app.get("/manifest.webmanifest",(q,s)=>s.sendFile(path.join(dir,"manifest.webmanifest")));
app.get("/sw.js",(q,s)=>s.sendFile(path.join(dir,"sw.js"))); 
async function readVtgPdf(pdfBuffer) {
  const pdf = await getDocument({
    data: new Uint8Array(pdfBuffer)
  }).promise;

  let fullText = "";

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();

    fullText += content.items
      .map(item => item.str)
      .join(" ") + "\n";
  }

  return {
    pages: pdf.numPages,
    text: fullText
  };
}
const has=x=>typeof x==="string"&&x.trim();
app.get("/api/health",(q,s)=>s.json({
ok:true,
dvlaConfigured:!!has(process.env.DVLA_API_KEY),
dvsaConfigured:!!(has(process.env.DVSA_CLIENT_ID)&&has(process.env.DVSA_CLIENT_SECRET)&&has(process.env.DVSA_TOKEN_URL)&&has(process.env.DVSA_API_KEY)),
r2Configured:!!(has(process.env.R2_ACCOUNT_ID)&&has(process.env.R2_ACCESS_KEY_ID)&&has(process.env.R2_SECRET_ACCESS_KEY)&&has(process.env.R2_BUCKET_NAME)&&has(process.env.R2_ENDPOINT)),
supabaseConfigured:!!(has(process.env.SUPABASE_URL)&&has(process.env.SUPABASE_SERVICE_ROLE_KEY))
}));
const certificateTypes = ["application/pdf", "image/jpeg", "image/png"];
app.post("/api/vtg-reader", express.raw({
  type: "application/pdf",
  limit: "15mb"
}), async (q, s) => {
  try {
    if (!q.body || !q.body.length) {
      return s.status(400).json({
        error: "Please upload a PDF certificate"
      });
    }

    const result = await readVtgPdf(q.body);

    s.json({
      ok: true,
      pages: result.pages,
      text: result.text
    });

  } catch (e) {
    console.error("VTG PDF reading failed:", e);
    s.status(500).json({
      error: "Could not read this PDF certificate"
    });
  }
});
app.post("/api/certificates/:registration", express.raw({
  type: certificateTypes,
  limit: "15mb"
}), async (q, s) => {
  const reg = String(q.params.registration).toUpperCase().replace(/[^A-Z0-9]/g, "");

  if (!/^(C\d{6}|[A-Z0-9]{2,8})$/.test(reg)) {
    return s.status(400).json({error:"Invalid vehicle registration or trailer C number"});
  }

  const type = q.headers["content-type"];
  if (!certificateTypes.includes(type) || !q.body?.length) {
    return s.status(400).json({error:"Upload a PDF, JPG or PNG certificate"});
  }

  try {
    const key = `certificates/${reg}/vtg-certificate`;
    await r2.send(new PutObjectCommand({
      Bucket: process.env.R2_BUCKET_NAME,
      Key: key,
      Body: q.body,
      ContentType: type
    }));
    s.json({ok:true, message:"Certificate uploaded successfully"});
  } catch (e) {
    console.error("Certificate upload failed:", e);
    s.status(500).json({error:"Certificate upload failed"});
  }
});

app.get("/api/certificates/:registration", async (q, s) => {
  const reg = String(q.params.registration).toUpperCase().replace(/[^A-Z0-9]/g, "");

  if (!/^(C\d{6}|[A-Z0-9]{2,8})$/.test(reg)) {
    return s.status(400).json({error:"Invalid vehicle registration or trailer C number"});
  }

  try {
    const result = await r2.send(new GetObjectCommand({
      Bucket: process.env.R2_BUCKET_NAME,
      Key: `certificates/${reg}/vtg-certificate`
    }));

    s.setHeader("Content-Type", result.ContentType || "application/octet-stream");
    s.setHeader("Content-Disposition", "inline");
    result.Body.pipe(s);
  } catch (e) {
    if (e.name === "NoSuchKey" || e.name === "NotFound") {
      return s.status(404).json({error:"No certificate uploaded for this vehicle"});
    }
    console.error("Certificate retrieval failed:", e);
    s.status(500).json({error:"Could not retrieve certificate"});
  }
});
app.post("/api/vehicle/:registration",async(q,s)=>{const reg=String(q.params.registration).toUpperCase().replace(/[^A-Z0-9]/g,"");if(reg.length<2||reg.length>8)return s.status(400).json({error:"Invalid registration"});const out={registration:reg,checkedAt:new Date().toISOString(),dvla:null,mot:null,plating:{status:"not_connected",message:"Full VTG plating certificate data needs a separately authorised source or verified document upload."},notices:[]};
if(/^C\d{6}$/.test(reg)){
out.dvla=null;
}else if(has(process.env.DVLA_API_KEY)){
try{
const r=await fetch("https://driver-vehicle-licensing.api.gov.uk/vehicle-enquiry/v1/vehicles",{
method:"POST",
headers:{
"x-api-key":process.env.DVLA_API_KEY,
"Content-Type":"application/json"
},
body:JSON.stringify({registrationNumber:reg})
});
const d=await r.json().catch(()=>({}));
if(r.ok)out.dvla=d;
else out.notices.push({source:"DVLA",message:"HTTP "+r.status});
}catch{
out.notices.push({source:"DVLA",message:"Request failed"});
}
}else{
out.notices.push({source:"DVLA",message:"API key not configured"});
}
if(has(process.env.DVSA_CLIENT_ID)&&has(process.env.DVSA_CLIENT_SECRET)&&has(process.env.DVSA_TOKEN_URL)&&has(process.env.DVSA_API_KEY)){try{const t=await fetch(process.env.DVSA_TOKEN_URL,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"client_credentials",client_id:process.env.DVSA_CLIENT_ID,client_secret:process.env.DVSA_CLIENT_SECRET,scope:process.env.DVSA_SCOPE||"https://tapi.dvsa.gov.uk/.default"})});const td=await t.json();if(!t.ok||!td.access_token)throw Error();const r=await fetch("https://history.mot.api.gov.uk/v1/trade/vehicles/registration/"+encodeURIComponent(reg),{headers:{Authorization:"Bearer "+td.access_token,"X-API-Key":process.env.DVSA_API_KEY,Accept:"application/json"}});const d=await r.json().catch(()=>({}));if(r.ok)out.mot=d;else if(r.status===404)out.mot={notFound:true};else out.notices.push({source:"DVSA",message:"HTTP "+r.status});}catch{out.notices.push({source:"DVSA",message:"MOT lookup failed; check API onboarding settings"});}}else out.notices.push({source:"DVSA",message:"API credentials not configured"});s.json(out);});
app.listen(process.env.PORT||3000,()=>console.log("HGV Check UK server started"));
