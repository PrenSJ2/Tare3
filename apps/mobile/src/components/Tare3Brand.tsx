import type { ColorValue } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);
const ThemedCircle = withUniwind(Circle);

// Traced from assets/tare3/mark.svg and wordmark.svg; keep the shapes in sync with them.
const MARK_T =
  "M312 206C312 197.2 319.2 190 328 190H441C449.8 190 457 197.2 457 206V640C457 692 479 722 522 722C540 722 556 717.5 572 710L608 814C575 838 528 856 476 856C372 856 312 792 312 688Z";
const MARK_BAR =
  "M252 362H550A16 16 0 0 1 566 378V454A16 16 0 0 1 550 470H252A16 16 0 0 1 236 454V378A16 16 0 0 1 252 362Z";
const MARK_BRANCHES = "M540 408L595 291M548 414L684 367M548 420L687 491";
const MARK_DOTS = [
  [620, 236],
  [740, 346],
  [740, 520],
] as const;
const MARK_THREE =
  "M792 138C800 117 820 106 843 106C871 106 890 122 890 146C890 168 872 184 846 184H834M846 184C875 184 895 201 895 226C895 253 872 270 843 270C817 270 797 259 788 237";
const WORDMARK_LETTERS =
  "M30 56V168C30 186 39 193 55 193H62M8 101H60M159 150A39 39 0 1 1 81 150A39 39 0 1 1 159 150M159 100V200M205 100V200M205 146C205 120 222 106 246 106H256M283 150H361A39 39 0 1 0 351.9 175.1";
const WORDMARK_THREE =
  "M386 52H424L401 79C417 77 430 88 430 103C430 118 418 128 403 128C392 128 384 123 380 115";
const TARE3_TEAL = "#14B8A6";

interface BrandColorProps {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}

/** The t³ mark in one color, for icon-sized slots. */
export function Tare3Mark(props: BrandColorProps) {
  const tint = { color: props.color, colorClassName: props.colorClassName };
  return (
    <Svg
      accessibilityLabel="Tare3"
      height={props.height}
      width={props.height}
      viewBox="180 90 780 780"
    >
      <ThemedPath {...tint} d={MARK_T} fill="currentColor" />
      <ThemedPath {...tint} d={MARK_BAR} fill="currentColor" />
      <ThemedPath {...tint} d={MARK_BRANCHES} stroke="currentColor" strokeWidth={46} />
      {MARK_DOTS.map(([cx, cy]) => (
        <ThemedCircle key={cx * 1000 + cy} {...tint} cx={cx} cy={cy} r={48} fill="currentColor" />
      ))}
      <ThemedPath
        {...tint}
        d={MARK_THREE}
        fill="none"
        stroke="currentColor"
        strokeWidth={38}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

/** The tare³ wordmark: letters in the given color, the raised 3 in Tare3 teal. */
export function Tare3Wordmark(props: BrandColorProps) {
  return (
    <Svg
      accessibilityLabel="Tare3"
      height={props.height}
      width={(props.height * 444) / 172}
      viewBox="0 38 444 172"
    >
      <ThemedPath
        d={WORDMARK_LETTERS}
        color={props.color}
        colorClassName={props.colorClassName}
        fill="none"
        stroke="currentColor"
        strokeWidth={22}
        strokeLinejoin="round"
      />
      <Path
        d={WORDMARK_THREE}
        fill="none"
        stroke={TARE3_TEAL}
        strokeWidth={13}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}
