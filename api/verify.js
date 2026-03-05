export default async function handler(req, res) {

  if (req.method !== "POST") {
    return res.status(405).json({ ok:false, message:"POST only"});
  }

  const PAYHIP_SECRET = process.env.PAYHIP_PRODUCT_SECRET_KEY;
  const ROBLOX_SECRET = process.env.ROBLOX_BACKEND_SECRET;

  const headerSecret = req.headers["x-roblox-secret"];

  if(headerSecret !== ROBLOX_SECRET){
    return res.status(401).json({ok:false,message:"Unauthorized"});
  }

  const {licenseKey} = req.body;

  if(!licenseKey){
    return res.status(400).json({ok:false,message:"Missing key"});
  }

  const verifyUrl = "https://payhip.com/api/v2/license/verify?license_key=" + encodeURIComponent(licenseKey);

  const verify = await fetch(verifyUrl,{
    method:"GET",
    headers:{
      "product-secret-key": PAYHIP_SECRET
    }
  });

  const text = await verify.text();

  if(!verify.ok || !text){
    return res.json({ok:false,message:"Key tidak valid"});
  }

  const data = JSON.parse(text).data;

  if(!data || data.enabled !== true){
    return res.json({ok:false,message:"Key tidak valid"});
  }

  return res.json({ok:true,message:"Key valid"});
}