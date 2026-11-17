import { createFileRoute } from "@tanstack/react-router";

import { RadioConsole } from "@/components/radio/console";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "วิทยุสื่อสาร | มูลนิธิเซิ่งหมู่ธารน้ำใจ" },
      {
        name: "description",
        content: "หน้าควบคุมวิทยุสื่อสารและระบบประสานงานทีมอาสากู้ภัย",
      },
      { property: "og:title", content: "วิทยุสื่อสาร | มูลนิธิเซิ่งหมู่ธารน้ำใจ" },
      {
        property: "og:description",
        content: "หน้าควบคุมวิทยุสื่อสารและระบบประสานงานทีมอาสากู้ภัย",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: RadioConsole,
});
