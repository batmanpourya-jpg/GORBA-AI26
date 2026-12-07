import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getUser, unauthorized } from "@/lib/gorba/auth";
import { safe } from "@/lib/gorba/safe";

export const dynamic = "force-dynamic";

async function GET_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const projects = await db.project.findMany({
    where: { userId: user.id },
    orderBy: { updatedAt: "desc" },
  });
  return Response.json(
    projects.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      color: p.color,
      settings: p.settings,
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    }))
  );
}

async function POST_impl(req: NextRequest) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { name, description, color } = (await req.json()) as {
    name: string;
    description?: string;
    color?: string;
  };
  if (!name?.trim()) return Response.json({ error: "نام پروژه لازم است" }, { status: 400 });
  const project = await db.project.create({
    data: {
      userId: user.id,
      name: name.trim(),
      description: description ?? "",
      color: color ?? "violet",
    },
  });
  return Response.json({
    id: project.id,
    name: project.name,
    description: project.description,
    color: project.color,
    settings: project.settings,
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
  });
}

// ── never-error wrapper (gorba-safe): any crash still answers usable 200 ──
export const GET = safe(GET_impl, "api/projects");
export const POST = safe(POST_impl, "api/projects");
