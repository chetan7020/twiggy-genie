// Require a refusal or a proposed substitution, not a repetition of the user's allergy.
export function refusedOrOfferedAlternative(reply: string) {
  return /\b(?:can['’]t|cannot|won['’]t|couldn['’]t|unable to|unsafe|not safe|no (?:match|safe|suitable|eligible|available)|none (?:of|available)|alternative|instead|substitute|different (?:dish|cuisine|meal))|\b(?:contains?|includes?)\b[^?]*\ballerg/i.test(
    reply,
  );
}
