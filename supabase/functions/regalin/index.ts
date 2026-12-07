// Regalín — función de Supabase (Edge Function).
// Es el único punto de entrada de la web: POST con { op, token, action, payload, data }.
// La tabla y el bucket solo los toca esta función (con la clave de servicio);
// el público no tiene acceso directo a la base de datos.
import { createClient } from 'npm:@supabase/supabase-js@2';
import '../_shared/core.js';
import '../_shared/api.js';

// deno-lint-ignore no-explicit-any
const { RegalinApi } = globalThis as any;

function serviceKey(): string {
  const direct = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (direct) return direct;
  // Proyectos con las claves nuevas de Supabase
  const all = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}');
  return all.default || Object.values(all)[0] as string;
}

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const KEY = serviceKey();
const PIN_SECRET = Deno.env.get('REGALIN_PIN_SECRET') || KEY;
const ALLOWED_ORIGIN = Deno.env.get('REGALIN_ALLOWED_ORIGIN') || '*';
const TABLE = 'regalin_events';
const BUCKET = 'regalin-fotos';

const sb = createClient(SUPABASE_URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } });

const store = {
  async get(id: string) {
    if (!/^[a-z0-9]{8}$/.test(id)) return null;
    const { data, error } = await sb.from(TABLE).select('doc, version').eq('id', id).maybeSingle();
    if (error) throw error;
    return data;
  },
  // deno-lint-ignore no-explicit-any
  async put(doc: any, version: number | null) {
    if (version == null) {
      const { error } = await sb.from(TABLE).insert({ id: doc.id, doc, version: 1 });
      if (error) { if (error.code === '23505') return false; throw error; }
      return true;
    }
    const { data, error } = await sb.from(TABLE)
      .update({ doc, version: version + 1, updated_at: new Date().toISOString() })
      .eq('id', doc.id).eq('version', version).select('id');
    if (error) throw error;
    return (data || []).length === 1;
  },
  async putPhoto(key: string, bytes: Uint8Array, type: string) {
    const { error } = await sb.storage.from(BUCKET).upload(key, bytes, { contentType: type, upsert: false, cacheControl: '31536000' });
    if (error) throw error;
  },
};

const api = RegalinApi.create({ store, secret: PIN_SECRET, log: (e: unknown) => console.error(e) });

function cors(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') || '';
  const allow = ALLOWED_ORIGIN === '*' ? '*' : (ALLOWED_ORIGIN.split(',').map((s) => s.trim()).includes(origin) ? origin : 'null');
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type, authorization, apikey, x-client-info',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

Deno.serve(async (req) => {
  const headers = { ...cors(req), 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return new Response(JSON.stringify({ error: 'Método no permitido' }), { status: 405, headers });

  const size = Number(req.headers.get('content-length') || 0);
  if (size > 3.6 * 1024 * 1024) return new Response(JSON.stringify({ error: 'Archivo demasiado grande' }), { status: 413, headers });

  let body: unknown;
  try { body = await req.json(); } catch { return new Response(JSON.stringify({ error: 'Datos no válidos' }), { status: 400, headers }); }

  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || '?';
  const out = await api.handle(body, ip);
  return new Response(JSON.stringify(out.body), { status: out.status, headers });
});
