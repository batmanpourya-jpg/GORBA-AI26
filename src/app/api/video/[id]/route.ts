import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getUser, unauthorized } from "@/lib/gorba/auth";
import { reapStaleJobs } from "@/lib/gorba/video-engine";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, ctx: Ctx) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  void reapStaleJobs();

  const { id } = await ctx.params;
  const job = await db.videoJob.findFirst({ where: { id, userId: user.id } });
  if (!job) return Response.json({ error: "یافت نشد" }, { status: 404 });

  if (job.status === "done" || job.status === "failed") {
    return Response.json({
      id: job.id,
      status: job.status,
      resultUrl: job.resultUrl,
      error: job.error,
      progress: job.progress ? JSON.parse(job.progress) : null,
    });
  }

  return Response.json({
    id: job.id,
    status: job.status,
    resultUrl: job.resultUrl,
    error: job.error,
    progress: job.progress ? JSON.parse(job.progress) : null,
  });
}
