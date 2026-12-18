# Recording the voice-over

9 short clips, one per scene. Record each one as its own voice memo, in a quiet room, phone about a hand's width from your mouth. Talk like you're explaining it to a friend, not reading. Small stumbles are fine.

Keep each clip **at or under** the time shown (a little over is OK: the screen recording is re-timed to your clips, but the whole video has to stay under 3:00).

Save the clips as `s1.m4a`, `s2.m4a`, … (m4a, mp3 or wav all work) in `video/narration/`, and tell me. I'll rebuild the video around your voice.

---

**s1 (≤ 12 s): Landing page**
December is shaadi season, and a lot of receptions happen on open lawns at night. Baithak plans the seating for that cold night, and then it looks after the night itself.

**s2 (≤ 16 s): Venue heat map (Amritsar, real forecast)**
This demo wedding is in Amritsar on the twenty-third, using that night's real forecast. Heaters, angithis, the open side gate and the wind turn the lawn into a heat map, so every table gets a feels-like temperature.

**s3 (≤ 20 s): Seat everyone: Step Functions + three CP-SAT runs**
Seat everyone starts an AWS Step Functions pipeline. Three CP-SAT optimisers race in parallel on Lambda, and the best plan wins. Families stay together, feuds stay apart, and every elder and baby gets a warm table. Click on Dadi to see why she's sitting there.

**s4 (≤ 19 s): RSVP inbox: WhatsApp screenshot read by Nova**
Then the family WhatsApp group gets busy. I drop in a screenshot, and Amazon Nova reads the Hinglish. Bua's mother-in-law is coming and needs a walker, Kunal can't make it, and Pinky has a cough, so keep her away from the smoke. I approve, and only the people affected move.

**s5 (≤ 19 s): Night Watch: 11 pm check**
On the night, Night Watch checks the forecast every hour using EventBridge Scheduler. By eleven it will feel about three degrees colder, so the groom's Nani and her baby grandson would lose their cozy table. Baithak moves just them, and emails the host through SNS.

**s6 (≤ 13 s): Heater planner**
Do we even have enough heaters? The tent house placed nine by feel, which leaves thirty-two guests in the cold at eleven. Eight in the right spots leave nobody chilly, and cost less.

**s7 (≤ 10 s): Venue from a photo**
Every lawn is different, so you can start from a photo of the tent house's sketch. Nova turns it into a venue you can seat right away.

**s8 (≤ 10 s): Find my seat + escort (phone)**
Guests scan a QR code at the gate to find their table, and can ask for a wheelchair escort. Volunteers see the queue on their phones.

**s9 (≤ 21 s): AWS architecture + console + end card**
It all runs on AWS. Amplify, API Gateway and Lambda, Step Functions, EventBridge Scheduler and SNS, DynamoDB, and Amazon Nova on Bedrock, with Strands Agents for the chat assistant. Baithak: keep Dadi warm, keep the uncles apart.

Feel free to change words to how you'd naturally say them. Just keep the facts (numbers, service names) as they are.
