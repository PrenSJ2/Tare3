import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";
import { T, useGT } from "gt-react";

import { Switch } from "../ui/switch";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

/** Tare3: projects as ticket boards in the sidebar, or T3's own layouts when off. */
export function TicketsSidebarRow() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...setting("tickets-sidebar")}
      description={
        <T>
          List each project's orchestrator and tickets in the sidebar, with each ticket's
          conversations under it. Turn off for the thread list, or the boring sidebar in Labs.
        </T>
      }
      resetAction={
        settings.ticketsSidebarEnabled !== DEFAULT_UNIFIED_SETTINGS.ticketsSidebarEnabled ? (
          <SettingResetButton
            ariaLabel={gt`Reset tickets sidebar to default`}
            onClick={() =>
              updateSettings({
                ticketsSidebarEnabled: DEFAULT_UNIFIED_SETTINGS.ticketsSidebarEnabled,
              })
            }
          />
        ) : null
      }
      control={
        <Switch
          checked={settings.ticketsSidebarEnabled}
          onCheckedChange={(checked) => updateSettings({ ticketsSidebarEnabled: Boolean(checked) })}
          aria-label={gt`Tickets sidebar`}
        />
      }
    />
  );
}
