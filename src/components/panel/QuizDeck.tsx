"use client";

import { Button } from "@heroui/react";
import { ArrowRight, CircleCheck, CircleX, RotateCcw, Star } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { Markdown } from "@/components/panel/Markdown";
import { quizOutput, type QuizCard } from "@/lib/contracts";

/** The cards of a stored quiz, or null when the stored text is not a usable quiz. */
export function parseQuiz(body: string): QuizCard[] | null {
  try {
    const parsed = quizOutput.safeParse(JSON.parse(body));
    return parsed.success ? parsed.data.cards.filter((c) => c.answer < c.options.length) : null;
  } catch {
    return null;
  }
}

/**
 * Positions 0..n-1 in an order that depends only on `seed`: the options of a card are laid out anew
 * every time the card comes up, without the layout changing while it is on screen.
 */
function shuffled(n: number, seed: number): number[] {
  const order = Array.from({ length: n }, (_, i) => i);
  let s = (seed * 2654435761) >>> 0 || 1;
  for (let i = n - 1; i > 0; i--) {
    // xorshift32
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    const j = s % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

function hash(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 31) + text.charCodeAt(i)) >>> 0;
  return h;
}

const face =
  "[grid-area:1/1] flex flex-col gap-4 rounded-2xl border border-border bg-surface p-6 shadow-surface [backface-visibility:hidden]";

interface Props {
  cards: QuizCard[];
  /** Every card has been answered right once. Called each time the deck is cleared. */
  onPassed: () => void;
  /** Shown under the cleared deck: where to go from here. */
  children?: ReactNode;
}

/**
 * Flash cards, one at a time: the question and its options on the front; picking one turns the card
 * over to show the right option and why. A card answered wrongly goes back to the end of the deck.
 */
export function QuizDeck({ cards, onPassed, children }: Props) {
  /** Cards still to be answered right, in the order they come up. */
  const [queue, setQueue] = useState<number[]>(() => cards.map((_, i) => i));
  /** The option picked on the card on top (its index in the card's own list), once it is turned. */
  const [picked, setPicked] = useState<number | null>(null);
  /** How many cards have come up: every showing is a fresh card, laid out anew. */
  const [shown, setShown] = useState(0);
  const deck = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);

  const current = queue[0];
  const card = current === undefined ? null : cards[current];
  // Seeded by the card as well: whoever wrote the cards tends to put the right option in the same place.
  const order = useMemo(
    () => (card ? shuffled(card.options.length, hash(card.question) + shown) : []),
    [card, shown],
  );
  const turned = picked !== null;
  const right = card !== null && picked === card.answer;

  // The keyboard follows the card: onto the way forward once it is turned, back to the deck for the next.
  useEffect(() => {
    const el = deck.current;
    if (!el || !(document.activeElement === document.body || el.contains(document.activeElement))) return;
    (turned ? next.current : el)?.focus({ preventScroll: true });
  }, [turned, shown]);

  const advance = () => {
    if (!turned) return;
    const rest = queue.slice(1);
    const upcoming = right ? rest : [...rest, current];
    setQueue(upcoming);
    setPicked(null);
    setShown((n) => n + 1);
    if (upcoming.length === 0) onPassed();
  };

  const restart = () => {
    setQueue(cards.map((_, i) => i));
    setPicked(null);
    setShown((n) => n + 1);
  };

  /** The whole turned card leads on, not only its button (which reports its own press). */
  const onCardClick = (e: MouseEvent) => {
    if (!(e.target as Element).closest("button, a")) advance();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!card || e.altKey || e.ctrlKey || e.metaKey) return;
    if (turned) {
      // Space or Enter anywhere on the deck; on the button itself they are its own press.
      if ((e.key === " " || e.key === "Enter") && e.target === e.currentTarget) {
        e.preventDefault();
        advance();
      }
      return;
    }
    const position = Number(e.key) - 1;
    if (Number.isInteger(position) && position >= 0 && position < order.length) {
      e.preventDefault();
      setPicked(order[position]);
    }
  };

  if (!card) {
    return (
      <div className="mfm-fade flex h-full flex-col items-center justify-center gap-6">
        <div className="relative">
          <span aria-hidden className="mfm-rainbow-glow !inset-0 !rounded-full" />
          <div className="mfm-rainbow mfm-celebrate relative flex size-24 items-center justify-center rounded-full border">
            <Star aria-label="测验通过" className="mfm-star size-11" fill="currentColor" />
          </div>
        </div>
        <Button size="sm" variant="tertiary" onPress={restart}>
          <RotateCcw className="size-4" />
          再来一遍
        </Button>
        {children}
      </div>
    );
  }

  return (
    <div
      ref={deck}
      className="flex h-full flex-col items-center gap-5 overflow-y-auto px-2 pt-2 pb-6 outline-none"
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <ol aria-label={`还剩 ${queue.length} 张，共 ${cards.length} 张`} className="flex gap-1.5">
        {cards.map((_, i) => (
          <li
            key={i}
            className={`size-2 rounded-full ${queue.includes(i) ? "bg-default" : "bg-[var(--mfm-star)]"} ${
              i === current ? "ring-2 ring-accent ring-offset-2 ring-offset-surface" : ""
            }`}
          />
        ))}
      </ol>

      {/* A new element for every showing: the next card arrives face up instead of turning back. */}
      <div key={shown} className="mfm-fade my-auto w-full max-w-xl [perspective:1400px]">
        <div
          className={`grid transition-transform duration-[450ms] ease-[cubic-bezier(0.22,1,0.36,1)] [transform-style:preserve-3d] motion-reduce:transition-none ${
            turned ? "[transform:rotateY(180deg)]" : ""
          }`}
        >
          <section aria-label="题目" className={face} inert={turned}>
            <div className="text-base font-medium">
              <Markdown>{card.question}</Markdown>
            </div>
            <div className="flex flex-col gap-2">
              {order.map((option, position) => (
                <Button
                  key={option}
                  fullWidth
                  className="h-auto min-h-10 justify-start gap-3 py-2 text-left font-normal whitespace-normal text-foreground"
                  variant="secondary"
                  onPress={() => setPicked(option)}
                >
                  <kbd className="shrink-0 font-mono text-xs text-muted">{position + 1}</kbd>
                  <Markdown>{card.options[option]}</Markdown>
                </Button>
              ))}
            </div>
          </section>

          <section
            aria-label="答案"
            className={`${face} cursor-pointer [transform:rotateY(180deg)]`}
            inert={!turned}
            onClick={onCardClick}
          >
            {/* What was picked, when it was wrong, and under it the option that is right. */}
            {picked !== null && !right && (
              <div className="flex items-start gap-3">
                <CircleX aria-label="你选的，不对" className="mt-0.5 size-5 shrink-0 text-danger" />
                <div className="min-w-0 text-muted line-through decoration-danger/50">
                  <Markdown>{card.options[picked]}</Markdown>
                </div>
              </div>
            )}
            <div className="flex items-start gap-3">
              <CircleCheck aria-label={right ? "答对了" : "正确答案"} className="mt-0.5 size-5 shrink-0 text-success" />
              <div className="min-w-0 font-medium">
                <Markdown>{card.options[card.answer]}</Markdown>
              </div>
            </div>
            <div className="text-muted">
              <Markdown>{card.explanation}</Markdown>
            </div>
            <Button ref={next} isIconOnly aria-label="下一张" className="mt-auto self-end" onPress={advance}>
              <ArrowRight className="size-4" />
            </Button>
          </section>
        </div>
      </div>
    </div>
  );
}
