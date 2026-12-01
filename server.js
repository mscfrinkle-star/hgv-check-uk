import express from "express"; import dotenv from "dotenv"; import path from "path"; import {fileURLToPath} from "url";
dotenv.config(); const app=express(),dir=path.dirname(fileURLToPath(import.meta.url)); app.use(express.json());app.get("/",(q,s)=>s.sendFile(path.join(dir,"index.html")));
app.get("/manifest.webmanifest",(q,s)=>s.sendFile(path.join(dir,"manifest.webmanifest")));
app.get("/sw.js",(q,s)=>s.sendFile(path.join(dir,"sw.js"))); 
const has=x=>typeof x==="string"&&x.trim();
app.get("/api/health",(q,s)=>s.json({
ok:true,
dvlaConfigured:!!has(process.env.DVLA_API_KEY),
dvsaConfigured:!!(has(process.env.DVSA_CLIENT_ID)&&has(process.env.DVSA_CLIENT_SECRET)&&has(process.env.DVSA_TOKEN_URL)&&has(process.env.DVSA_API_KEY)),
r2Configured:!!(has(process.env.R2_ACCOUNT_ID)&&has(process.env.R2_ACCESS_KEY_ID)&&has(process.env.R2_SECRET_ACCESS_KEY)&&has(process.env.R2_BUCKET_NAME)&&has(process.env.R2_ENDPOINT))
}));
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
