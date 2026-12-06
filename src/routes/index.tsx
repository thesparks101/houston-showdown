import { createFileRoute } from "@tanstack/react-router";
import { FightGame } from "@/game/fight";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  return <FightGame />;
}
