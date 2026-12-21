import { useAtomValue } from "@effect/atom-react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { InboxIcon } from "lucide-react";

import { needsYou } from "../../state/needsYou";
import { Badge } from "../ui/badge";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebarMobile } from "../ui/sidebar";
import { TareMemoryNeedsYouSource } from "./TareMemoryNeedsYouSource";

const NEEDS_YOU_PATH = "/needs-you";

export function SidebarNeedsYouEntry() {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const count = useAtomValue(needsYou.countAtom);
  const open = useLocation({ select: (location) => location.pathname === NEEDS_YOU_PATH });
  return (
    <SidebarMenu className="mb-1">
      <TareMemoryNeedsYouSource />
      <SidebarMenuItem>
        <SidebarMenuButton
          isActive={open}
          aria-label={
            count > 0
              ? gt`Needs you, ${{ count }} waiting`
              : gt({ context: "page name" })`Needs you`
          }
          onClick={() => {
            if (isMobile) setOpenMobile(false);
            void navigate({ to: NEEDS_YOU_PATH });
          }}
        >
          <InboxIcon />
          <span className="min-w-0 flex-1">
            <T context="page name">Needs you</T>
          </span>
          {count > 0 ? (
            <Badge aria-hidden size="sm" variant="warning">
              {count}
            </Badge>
          ) : null}
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
