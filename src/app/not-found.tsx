import { Compass } from "lucide-react";
import { Card, EmptyState, LinkButton } from "@/components/ui";

export default function NotFound() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <Card className="w-full max-w-md">
        <EmptyState
          icon={<Compass className="h-5 w-5" />}
          title="Page not found"
          message="The page you are looking for doesn't exist."
          action={<LinkButton href="/">Go to dashboard</LinkButton>}
        />
      </Card>
    </div>
  );
}
