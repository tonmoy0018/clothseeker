import { getCurrentUser } from "@/lib/auth/session";
import { getPrisma } from "@/lib/db";
import { patternData } from "@/lib/production/pattern-data";
import { buildPatternPdf } from "@/lib/production/pdf/pattern";
import { pdfResponse } from "@/lib/production/pdf/response";
import { getAdminOrder } from "@/lib/production/queries";
import { getStorage } from "@/lib/storage/supabase";

// The sewing pattern of a made-to-measure T-shirt in an order (team only). Other items have none.
export async function GET(_request: Request, { params }: RouteContext<"/admin/orders/[id]/items/[itemId]/pattern">) {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") {
    return new Response("Not found", { status: 404 });
  }
  const { id, itemId } = await params;
  const db = getPrisma();
  const order = await getAdminOrder(db, user, id);
  const item = order?.items.find((i) => i.id === itemId);
  const data = order && item ? await patternData(db, getStorage(), order, item) : null;
  if (!order || !item || !data) {
    return new Response("Not found", { status: 404 });
  }
  return pdfResponse(await buildPatternPdf(data), `pattern-${order.number}-${item.id.slice(0, 8)}.pdf`);
}
