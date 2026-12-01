/**
 * When a submission must wait for the room to be empty.
 *
 * The paper is marked as the student's own work, so the moment it is sent should
 * not be a moment with someone else in frame or a conversation in the room. The
 * student is the only person who can fix this, and only if they are told, so the
 * hold names the problem and what to do — a silent refusal would just look like
 * a broken button.
 *
 * The hold is deliberately narrow. It covers the two things a student can
 * actually clear (a second face, another voice) and nothing else: a dark camera
 * or a lost signal is an equipment fault, and trapping a paper behind a device
 * that may not come back would cost the student the exam. Those stay warnings
 * that the teacher sees in the integrity record.
 */

export type HoldInput = {
  faceVerdict: string | null;
  audioVerdict: string | null;
  /** Whether the paper actually requires a microphone. */
  audioRequired: boolean;
};

export type Hold = {
  /** Short line naming what is blocking the send. */
  title: string;
  /** What the student should do about it. */
  detail: string;
};

const HOLD_OTHER_PERSON: Hold = {
  title: "Kuna mtu mwingine kwenye kamera",
  detail:
    "Mtihani hauwezi kutumwa mpaka uwe peke yako. Mwambie huyo mtu aondoke, kisha subiri sekunde chache.",
};

const HOLD_OTHER_VOICE: Hold = {
  title: "Kuna sauti ya mtu mwingine",
  detail: "Mtihani hauwezi kutumwa wakati kuna mtu anazungumza karibu nawe. Subiri ukimya.",
};

/**
 * The reason the send must wait, or `null` when it may go ahead.
 *
 * `multiple` is the only face verdict that holds: `absent` means the student has
 * stepped away, which is their own paper to lose, and `looking_away` is a glance,
 * not a second person.
 */
export function submitHold(input: HoldInput): Hold | null {
  if (input.faceVerdict === "multiple") return HOLD_OTHER_PERSON;
  if (input.audioRequired && input.audioVerdict === "talking") return HOLD_OTHER_VOICE;
  return null;
}
