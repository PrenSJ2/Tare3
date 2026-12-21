import type { ReactNode } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";

export function DetailSection(props: { readonly title: string; readonly children: ReactNode }) {
  return (
    <View className="gap-1">
      <Text className="font-t3-medium text-xs text-foreground-muted">{props.title}</Text>
      {props.children}
    </View>
  );
}

export function DetailFacts(props: {
  readonly facts: ReadonlyArray<{
    readonly label: string;
    readonly value: string;
    readonly tone?: "warning";
  }>;
}) {
  return (
    <View className="gap-2">
      {props.facts.map((fact) => (
        <View key={fact.label} className="flex-row gap-3">
          <Text className="w-24 text-sm text-foreground-muted">{fact.label}</Text>
          <Text
            className={cn(
              "min-w-0 flex-1 text-sm",
              fact.tone === "warning" ? "text-warning-foreground" : "text-foreground",
            )}
          >
            {fact.value}
          </Text>
        </View>
      ))}
    </View>
  );
}
