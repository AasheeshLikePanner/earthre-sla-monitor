import { redirect } from "next/navigation";
import { getNewestUploadId } from "@/lib/data";

export const dynamic = "force-dynamic";

export default async function Home() {
  const id = await getNewestUploadId();
  redirect(id ? `/uploads/${id}` : "/upload");
}
