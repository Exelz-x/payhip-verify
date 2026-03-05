import { createClient } from "@supabase/supabase-js";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, message: "POST only" });
  }

  const SUPABASE_URL = process.env.SUPABASE_URL;
  const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return res.status(500).json({ ok: false, active: false, message: "Server env missing" });
  }

  const { userId } = req.body || {};
  if (userId === undefined || userId === null) {
    return res.status(400).json({ ok: false, active: false, message: "Missing userId" });
  }

  const uid = String(userId).trim();
  if (!uid.match(/^\d+$/)) {
    return res.status(400).json({ ok: false, active: false, message: "Invalid userId" });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });

  // Whitelist rule: user is allowed if any row exists with status='claimed'
  const { data, error } = await supabase
    .from("license_claims")
    .select("roblox_user_id,status")
    .eq("roblox_user_id", uid)
    .eq("status", "claimed")
    .limit(1);

  if (error) {
    return res.status(200).json({ ok: false, active: false, message: "DB error" });
  }

  const active = Array.isArray(data) && data.length > 0;
  return res.status(200).json({ ok: true, active });
}