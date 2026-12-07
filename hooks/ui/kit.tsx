import type { ElementTable, RenderChildren } from 'claude-code'
import type { El } from './ctx.ts'
import { INK, RULE_WIDTH, hairline, icon } from './icons.ts'
import type { IconName } from './icons.ts'

/**
 * The pane's shared pieces.
 *
 * Every view composes these instead of hand-rolling a row, a heading or an
 * empty state, so spacing, alignment and state treatment are decided once.
 * Spacing uses the host's own step scale (`xs`…`xl`) rather than raw cell
 * counts, so the rhythm follows the desktop's design system.
 *
 * The element table arrives as a prop, never as `$`: the engine refuses a
 * module that puts the engine interface inside an object it draws.
 */

type El2 = ElementTable<'desktop'>

/** Called, not drawn: an icon has no children and no press of its own. */
export function Icon(el: El2, name: IconName, color: string = INK.muted, size = 14): El {
  return <el.Svg key={`i-${name}-${color}-${size}`} source={icon(name, color, size)} alt={name} width={size} height={size} />
}

/** A hairline that separates groups without drawing a card. */
export function Rule(el: El2, key = 'rule'): El {
  return (
    <el.Box key={key} overflow="hidden" flexShrink={0}>
      <el.Svg source={hairline(INK.rule, 1)} alt="separator" width={RULE_WIDTH} height={1} />
    </el.Box>
  )
}

/**
 * A checkbox, as one `Text` glyph.
 *
 * A `Button` takes only strings and `Text` as children — the engine refuses
 * any other element inside one — so a tick drawn as a `Box` or an `Svg` would
 * either be refused outright or swallow the press. A glyph is a `Text`, so it
 * can sit inside the row's checkbox Button and be pressed like its label.
 *
 * A ballot glyph rather than a bordered Box for the same reason, and because
 * `Box` sizes count in character cells: a border spends a cell on every side,
 * leaving a one-cell box nothing to draw in.
 */
export function CheckBox(el: El2, isChecked: boolean): El {
  const { Text } = el
  return (
    <Text size="caption" mono color={isChecked ? INK.accent : INK.muted} weight={isChecked ? 'bold' : 'regular'}>
      {isChecked ? '☑' : '☐'}
    </Text>
  )
}

/**
 * A group heading: icon, name, count, and one action on the right.
 *
 * The count is part of the heading rather than a separate line, and the action
 * names what it will do to how many, so a bulk press is never a surprise.
 */
export function Section(props: {
  el: El2
  key: string
  title: string
  icon?: IconName
  count?: number
  tone?: string
  action?: El | null
}): El {
  const { Box, Text } = props.el
  return (
    <Box key={props.key} flexDirection="row" alignItems="center" columnGap="xs" paddingX="xs" paddingY="xs">
      {props.icon ? Icon(props.el, props.icon, props.tone ?? INK.muted, 13) : null}
      <Text size="caption" weight="semibold" color={props.tone ?? 'subtle'}>{props.title}</Text>
      {props.count !== undefined && <Text size="caption" color="subtle" tabular>{props.count}</Text>}
      <Box flexGrow={1} />
      {props.action ?? null}
    </Box>
  )
}

/**
 * A list row's surface: selection and hover live on the Box, so the whole
 * strip reads as one line and the pressable label sits inside it.
 */
export function RowSurface(props: { el: El2; key: string; isSelected?: boolean; children?: RenderChildren }): El {
  const { Box } = props.el
  return (
    <Box
      key={props.key}
      flexDirection="row"
      alignItems="center"
      columnGap="xs"
      paddingX="xs"
      paddingY="xs"
      backgroundColor={props.isSelected ? INK.selected : undefined}
      hover={{ backgroundColor: props.isSelected ? INK.selected : INK.hover }}
    >
      {props.children}
    </Box>
  )
}

/**
 * An empty state: one line naming what is absent, and the action that fills it.
 * No paragraph explaining the feature — the action's own label does that.
 */
export function Empty(props: { el: El2; key: string; icon: IconName; title: string; action?: El | null }): El {
  const { Box, Text } = props.el
  return (
    <Box key={props.key} flexDirection="column" alignItems="flex-start" rowGap="sm" paddingY="md">
      <Box flexDirection="row" alignItems="center" columnGap="xs">
        {Icon(props.el, props.icon, INK.muted, 15)}
        <Text color="subtle">{props.title}</Text>
      </Box>
      {props.action ?? null}
    </Box>
  )
}

/** A small read-only figure with a label, for counts that sit beside a title. */
export function Figure(props: { el: El2; key: string; icon?: IconName; text: string; tone?: string }): El {
  const { Box, Text } = props.el
  return (
    <Box key={props.key} flexDirection="row" alignItems="center" columnGap="xs">
      {props.icon ? Icon(props.el, props.icon, props.tone ?? INK.muted, 12) : null}
      <Text size="caption" color={props.tone ?? 'subtle'} tabular>{props.text}</Text>
    </Box>
  )
}

/** An inset surface for a detail panel — a wash, not a bordered card. */
export function Panel(props: { el: El2; key: string; children?: RenderChildren }): El {
  const { Box } = props.el
  return (
    <Box key={props.key} flexDirection="column" rowGap="sm" paddingX="sm" paddingY="sm" backgroundColor={INK.field}>
      {props.children}
    </Box>
  )
}

/**
 * A quiet action: icon, label, and a hover wash over both.
 *
 * The press stays on the `Button` — an `Svg` passes none through — so the icon
 * sits beside it inside one keyed Box, which is what makes the whole strip
 * respond to the pointer.
 */
export function Action(props: {
  el: El2
  key: string
  icon: IconName
  label: string
  onPress: () => void
  isDisabled?: boolean
  hotkey?: string
}): El {
  const { Box, Text, Button } = props.el
  const ink = props.isDisabled ? INK.rule : INK.muted
  return (
    <Box
      key={`act-${props.key}`}
      flexDirection="row"
      alignItems="center"
      columnGap="xs"
      paddingX="xs"
      paddingY="xs"
      hover={{ backgroundColor: props.isDisabled ? undefined : INK.hover }}
    >
      {Icon(props.el, props.icon, ink, 13)}
      <Button key={props.key} plain hotkey={props.hotkey} dimColor={props.isDisabled} onPress={props.onPress}>
        <Text size="caption" color="subtle">{props.label}</Text>
      </Button>
    </Box>
  )
}