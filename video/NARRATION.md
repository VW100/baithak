# Recording the voice-over

Nine short clips, one per scene. Record each one as its own voice memo, in a quiet room, phone about a hand's width from your mouth. Talk like you're explaining it to a friend, not reading. Small stumbles are fine.

Keep each clip **at or under** the time shown. If a clip runs long, the video re-times itself to fit, but the whole video has to stay under 3:00.

Save the clips as `s1.m4a`, `s2.m4a`, … (any of m4a, mp3 or wav works) and drop them in `video/narration/`. Then rebuild the video.

---

**s1 (≤ 15 s): landing page**
December is shaadi season, and a lot of receptions happen on open lawns at night, when it's eight degrees out. Whoever makes the seating chart has to keep Dadi warm and keep the feuding uncles apart. Baithak does that for them.

**s2 (≤ 20 s): the heat map**
Here's a demo wedding: four hundred guests and forty-two tables on a lawn in Jaipur. The venue works like a heat map. Heaters and angithis warm things up, the open side gate sends in a cold draught, and the angithi smoke drifts with the wind. So every table gets a feels-like temperature.

**s3 (≤ 16 s): rules in plain words**
These are the family rules. Pappu Chacha and Tinku Mama haven't spoken since a property dispute, so they have to be eighteen metres apart. I can also type a rule the way I'd say it, and Amazon Nova on Bedrock picks the right guests and turns it into a rule.

**s4a (≤ 19 s): pressing "Seat everyone"**
Seat everyone starts an AWS Step Functions pipeline. It checks the request is possible, then three CP-SAT optimisers race in parallel on Lambda, each working through about six thousand decisions. The best plan is scored, and Nova writes a short note for the host.

**s4b (≤ 13 s): the result**
Families stay together, wheelchair users get the paved aisle, asthmatic guests stay out of the smoke, and every feud is kept apart. Click on Dadi and it explains why she's sitting where she is.

**s5 (≤ 25 s): the Guptas call**
Now the real problem. It's the day of the reception and the Gupta family just confirmed. That's six more people, including Bauji, who's eighty-eight and in a wheelchair, and a six-month-old baby. Baithak doesn't start over. It repairs the plan, and rewards every guest it leaves alone. A few seconds later the Guptas are seated, and almost everyone else hasn't moved.

**s6 (≤ 15 s): Ask Baithak**
For quick changes there's Ask Baithak, an agent built with Strands Agents. I tell it Neelam Mausi sprained her ankle at the sangeet. It records that she needs a wheelchair now, and starts the same minimal re-seat by itself.

**s7 (≤ 7 s): find my seat**
Guests scan a QR code at the gate, type their name, and see their table, who they're sitting with, and how to get there.

**s8 (≤ 21 s): AWS**
It all runs on AWS. Amplify hosts the app. API Gateway and Lambda run the API. Step Functions runs the seating pipeline. DynamoDB keeps every version of the plan, and Nova on Bedrock handles the language. Baithak: keep Dadi warm, keep the uncles apart.

Feel free to change words to how you'd naturally say them. Just keep the facts (numbers, service names) as they are.
