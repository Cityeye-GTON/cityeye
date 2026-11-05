import { createServerSupabaseClient } from './supabaseServer.js';

const DIRECTION_SELECT =
  'slug,name,name_kk,region,region_kk,module,map_lat,map_lng,map_zoom,settings';

export async function readActiveDirections() {
  const supabase = createServerSupabaseClient();
  const { data, error } = await supabase
    .from('directions')
    .select(DIRECTION_SELECT)
    .eq('is_active', true)
    .order('sort_order', { ascending: true });

  if (error) throw new Error(error.message || 'Failed to read directions');
  return data ?? [];
}
