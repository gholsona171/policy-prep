/* Shuffled choices (Anton, 4 Dec 2026). Retaking a part showed the four choices in the
   same places every time, so the answer could be remembered by its spot instead of by
   the rule. Every sitting and every mock exam now deals each question's choices in a new
   order. A question is copied, never changed: the copy carries the dealt choices, the
   answer's new place, and the "Explain it" option numbers moved with them, so the
   letters the app draws always match what is on screen. `order` keeps where each shown
   choice came from, so a recorded pick is stored in the bank's own numbering.
   No question's wording depends on choice position (checked over every bank: no "both
   of the above" or "A and B" choices), so every question is shuffled. */

/** A copy of question `q` with its choices dealt in a random order. */
export function mixChoices(q, rand = Math.random) {
  const order = q.choices.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const at = (orig) => order.indexOf(orig);
  const e = q.explain;
  return {
    ...q,
    order,
    choices: order.map((i) => q.choices[i]),
    answer: at(q.answer),
    explain: e?.plain ? { ...e, others: (e.others ?? []).map((o) => ({ ...o, options: o.options.map(at) })) } : e,
  };
}

/** The bank's own number for the choice shown at place `n` of question `q`. */
export const bankChoice = (q, n) => (Array.isArray(q.order) ? q.order[n] : n);
