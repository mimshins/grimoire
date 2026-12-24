// Token arithmetic for content/ai-engineering/agents/agent-skills.md.
// Run: node scripts/experiments/agent-skills.ts
// The givens come from the entry: about 100 tokens to list one skill (the
// specification), about 1,200 tokens for one SKILL.md body (SkillsBench median).

const LISTING = 100;
const BODY = 1_200;
const CALLS = 20;
const LOADED_ON_CALL = 3;

const allInPrompt = (skills: number) => skills * BODY;
const withSkills = (skills: number, loaded: number) =>
  skills * LISTING + loaded * BODY;

console.log("Tokens in context per model call, one skill loaded");
for (const skills of [5, 10, 20, 40]) {
  console.log(
    `${skills} skills: all in prompt ${allInPrompt(skills)}, skills ${withSkills(skills, 1)}`,
  );
}

const callsWithBody = CALLS - LOADED_ON_CALL + 1;
const sessionPrompt = allInPrompt(20) * CALLS;
const sessionSkills = withSkills(20, 0) * CALLS + BODY * callsWithBody;
console.log(`Session of ${CALLS} calls, 20 skills`);
console.log(`all in prompt: ${sessionPrompt}`);
console.log(
  `skills: ${withSkills(20, 0) * CALLS} listing + ${BODY * callsWithBody} body = ${sessionSkills}`,
);
console.log(`ratio: ${(sessionPrompt / sessionSkills).toFixed(1)}`);
