import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval("fail stalled notifications", { minutes: 5 }, internal.automation.failStalled, {});

export default crons;
