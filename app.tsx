import { definePluginApp } from "@get-bb/plugin-sdk/app";
import { BotDashboardPage } from "@/components/bot-dashboard";
import { BotOrchestratorSidebar } from "@/components/bot-sidebar";
import {
  BotThreadHeaderRow,
  BotThreadInfoSection,
  BotWorkerRowMetadata,
  useWorkerRowMetadata,
} from "@/components/thread-chrome";
import "./app.css";

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: "bots-dashboard",
    title: "Боты",
    icon: "Bot",
    path: "bots",
    component: BotDashboardPage,
  });

  app.slots.experimental_threadList({
    id: "bots-above-projects",
    title: "Боты над проектами",
    description:
      "Показывает ботов-оркестраторов над списком проектов BB. Делегированные воркер-треды запускаются внутри своих проектов.",
    component: BotOrchestratorSidebar,
  });

  app.slots.experimental_threadHeaderRow({
    id: "bot-thread-header",
    order: 10,
    component: BotThreadHeaderRow,
  });

  app.slots.experimental_threadRowMetadata({
    id: "bot-worker-badge",
    order: 10,
    useData: useWorkerRowMetadata,
    component: BotWorkerRowMetadata,
  });

  app.slots.experimental_threadInfoSection({
    id: "bot-prompt-preview",
    group: "0_bot",
    component: BotThreadInfoSection,
  });
});
