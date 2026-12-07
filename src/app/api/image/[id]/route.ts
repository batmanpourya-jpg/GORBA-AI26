import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getUser, unauthorized } from "@/lib/gorba/auth";
import { reapStaleImageJobs } from "@/lib/gorba/image-engine";

type Ctx = { params: Promise<{ id: string }> };

/** Poll an image job: { status, progress, assets, error, prompt } */
export async function GET(req: NextRequest, ctx: Ctx) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  void reapStaleImageJobs();

  const { id } = await ctx.params;
  const job = await db.imageJob.findFirst({ where: { id, userId: user.id } });
  if (!job) return Response.json({ error: "یافت نشد" }, { status: 404 });

  let assets: string[] = [];
  if (job.assetIds) {
    try {
      assets = JSON.parse(job.assetIds) as string[];
    } catch {
      /* noop */
    }
  }

  return Response.json({
    id: job.id,
    status: job.status,
    assets,
    error: job.error,
    progress: job.progress ? JSON.parse(job.progress) : null,
    prompt: job.prompt,
  });
}
