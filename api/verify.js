import { createClient } from "@supabase/supabase-js";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, message: "POST only" });
  }

  const PAYHIP_SECRET = process.env.PAYHIP_PRODUCT_SECRET_KEY;
  const ROBLOX_SECRET = process.env.ROBLOX_BACKEND_SECRET;

  const SUPABASE_URL = process.env.SUPABASE_URL;
  const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!PAYHIP_SECRET || !ROBLOX_SECRET || !SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return res.status(500).json({ ok: false, message: "Server env missing" });
  }

  const headerSecret = req.headers["x-roblox-secret"];
  if (headerSecret !== ROBLOX_SECRET) {
    return res.status(401).json({ ok: false, message: "Unauthorized" });
  }

  const { licenseKey, userId, username } = req.body || {};
  if (!licenseKey || !userId) {
    return res.status(400).json({ ok: false, message: "Missing licenseKey/userId" });
  }

  const key = String(licenseKey).trim();
  const uid = String(userId);
  const uname = String(username || "");

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });

  // ============= STEP 1: "Claim" dulu (anti race condition) =============
  // Coba insert claim baru.
  // Kalau key sudah ada, kita ambil data existing dan cek userId-nya.
  const insertRes = await supabase
    .from("license_claims")
    .insert({
      license_key: key,
      roblox_user_id: uid,
      roblox_username: uname,
      status: "pending",
    });

  if (insertRes.error) {
    // Kemungkinan besar karena primary key conflict (key sudah pernah di-claim)
    const { data: existing, error: fetchErr } = await supabase
      .from("license_claims")
      .select("roblox_user_id, status")
      .eq("license_key", key)
      .maybeSingle();

    if (fetchErr || !existing) {
      return res.status(500).json({ ok: false, message: "DB error (fetch claim)" });
    }

    // Kalau key sudah diklaim user lain => tolak
    if (String(existing.roblox_user_id) !== uid) {
      return res.json({ ok: false, message: "Key sudah diklaim oleh user lain." });
    }

    // Kalau user yang sama retry => lanjut verifikasi Payhip
  }

  // ============= STEP 2: Verify ke Payhip =============
  const verifyUrl =
    "https://payhip.com/api/v2/license/verify?license_key=" + encodeURIComponent(key);

  const verifyResp = await fetch(verifyUrl, {
    method: "GET",
    headers: { "product-secret-key": PAYHIP_SECRET },
  });

  const verifyText = await verifyResp.text();
  if (!verifyResp.ok || !verifyText) {
    // rollback claim kalau ternyata invalid (biar key tidak nyangkut)
    await supabase.from("license_claims").delete().eq("license_key", key).eq("roblox_user_id", uid);
    return res.json({ ok: false, message: "Key tidak valid" });
  }

  let data;
  try {
    data = JSON.parse(verifyText)?.data;
  } catch {
    data = null;
  }

  if (!data || data.enabled !== true) {
    await supabase.from("license_claims").delete().eq("license_key", key).eq("roblox_user_id", uid);
    return res.json({ ok: false, message: "Key tidak valid / nonaktif" });
  }

  // Kalau Payhip bilang sudah pernah dipakai (uses >= 1)
  // - jika klaim user ini memang yang tersimpan => boleh (retry)
  // - jika klaim tidak ada (harusnya sudah ada karena table PK) => tolak
  if (typeof data.uses === "number" && data.uses >= 1) {
    // Pastikan status di DB jadi claimed (biar rapi)
    await supabase
      .from("license_claims")
      .update({ status: "claimed", claimed_at: new Date().toISOString() })
      .eq("license_key", key)
      .eq("roblox_user_id", uid);

    return res.json({ ok: true, message: "Key valid (sudah terikat ke akun ini)" });
  }

  // ============= STEP 3: Kunci "sekali pakai" di Payhip (increase usage) =============
  const usageResp = await fetch("https://payhip.com/api/v2/license/usage", {
    method: "PUT",
    headers: {
      "product-secret-key": PAYHIP_SECRET,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ license_key: key }),
  });

  const usageText = await usageResp.text();
  if (!usageResp.ok || !usageText) {
    // Kalau gagal lock usage, rollback claim biar user bisa coba lagi
    await supabase.from("license_claims").delete().eq("license_key", key).eq("roblox_user_id", uid);
    return res.json({ ok: false, message: "Gagal mengunci key. Coba lagi." });
  }

  // Update status claimed
  await supabase
    .from("license_claims")
    .update({ status: "claimed", claimed_at: new Date().toISOString() })
    .eq("license_key", key)
    .eq("roblox_user_id", uid);

  return res.json({ ok: true, message: "Key valid. Terkunci untuk akun ini." });
}