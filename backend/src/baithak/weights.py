"""Objective weights shared by the CP-SAT model and the greedy warm start."""
W_HEARING = 4
W_KIDS_FIRE = 3
W_NEAR = 2
W_TOGETHER = 3000
W_SOFT_APART = 2500
W_SIDE = 60
W_STAY = 1000
W_COZY = 350   # per elder/infant at a cozy (>=17C) table: matches what the host sees
W_COZY_REPAIR = 5000  # during a repair, keeping an elder/baby cozy beats leaving a family of adults put
W_CHILL = 2500  # per elder/infant at a chilly (<14C) table: worth moving a family of 2-3 adults
