import React from "react"
import { Kbd, KbdGroup } from "@/components/ui/kbd"

interface ShortcutHintProps {
  /** Action name shown before the keys; omit to show only the keys */
  label?: React.ReactNode
  /** Alternative keys or key combos for the action, e.g. ["←", "A", "Del"] or ["Ctrl+Z"] */
  keys: string[]
}

/**
 * Renders an action label followed by its keyboard shortcuts as key badges,
 * replacing the older "Label (A / B)" bracket notation.
 */
export const ShortcutHint: React.FC<ShortcutHintProps> = ({ label, keys }) => (
  <span className="inline-flex items-center gap-2">
    {label !== undefined && <span>{label}</span>}
    <KbdGroup>
      {keys.map((key) => (
        <Kbd key={key}>{key}</Kbd>
      ))}
    </KbdGroup>
  </span>
)
