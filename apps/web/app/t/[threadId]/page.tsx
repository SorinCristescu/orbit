import type { Id } from "@orbit/backend/dataModel";
import { ChatRoute } from "../../chat-route";

export default async function Page({ params }: { params: Promise<{ threadId: string }> }) {
  const { threadId } = await params;
  return <ChatRoute threadId={threadId as Id<"threads">} />;
}
