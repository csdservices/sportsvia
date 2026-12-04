// Starter sets of roles an organisation can copy when it sets up. They're only a
// starting point: once added, the roles belong to the organisation and can be
// edited like any other. Requirements use the SportsVIA qualification list.
export const ROLE_TEMPLATES = [
  {
    id: 'learn_to_swim',
    name: 'Learn to swim school',
    description: 'For swim schools teaching children and adults to swim.',
    roles: [
      {
        name: 'Administration', department: 'Administration',
        notes: 'Front desk, bookings and enquiries.',
        requirements: [
          { level: 'mandatory', rule: { family: 'wwcc_paid' } },
          { level: 'desired', rule: 'first_aid' },
          { level: 'desired', rule: 'cpr' },
        ],
      },
      {
        name: 'Learn to Swim Instructor', department: 'Learn to Swim',
        notes: 'Teaches lessons in the water.',
        requirements: [
          { level: 'mandatory', rule: { family: 'wwcc_paid' } },
          { level: 'mandatory', rule: 'cpr' },
          { level: 'mandatory', rule: 'swim_teacher' },
          { level: 'desired', rule: 'first_aid' },
          { level: 'desired', rule: 'end_babies' },
          { level: 'desired', rule: 'end_access_incl' },
        ],
      },
      {
        name: 'Cleaner', department: 'Facilities',
        notes: 'Works on site while children are present.',
        requirements: [
          { level: 'mandatory', rule: { family: 'wwcc_paid' } },
        ],
      },
    ],
  },
  {
    id: 'swim_club',
    name: 'Swimming club',
    description: 'Competitive or community swimming clubs with coaches and volunteers.',
    roles: [
      { name: 'Head Coach', department: 'Coaching', notes: 'Leads the squad program.',
        requirements: [{ level: 'mandatory', rule: { family: 'wwcc_paid' } }, { level: 'mandatory', rule: 'cpr' }, { level: 'mandatory', rule: 'swim_coach_licence' }, { level: 'desired', rule: 'first_aid' }, { level: 'desired', rule: 'sia_safeguarding' }] },
      { name: 'Assistant Coach', department: 'Coaching', notes: 'Helps run sessions under a coach.',
        requirements: [{ level: 'mandatory', rule: { family: 'wwcc_paid' } }, { level: 'mandatory', rule: 'cpr' }, { level: 'desired', rule: 'swim_coach_licence' }] },
      { name: 'Team Manager', department: 'Volunteers', notes: 'Looks after swimmers at meets and on trips.',
        requirements: [{ level: 'mandatory', rule: { family: ['wwcc_volunteer', 'wwcc_paid'] } }, { level: 'desired', rule: 'first_aid' }] },
      { name: 'Volunteer', department: 'Volunteers', notes: 'Timekeeping, canteen and meet days.',
        requirements: [{ level: 'mandatory', rule: { family: ['wwcc_volunteer', 'wwcc_paid'] } }] },
    ],
  },
  {
    id: 'tennis_club',
    name: 'Tennis club',
    description: 'Tennis clubs and coaching programs.',
    roles: [
      { name: 'Tennis Coach', department: 'Coaching', notes: 'Runs lessons and squads.',
        requirements: [{ level: 'mandatory', rule: { family: 'wwcc_paid' } }, { level: 'mandatory', rule: { any_of: ['ta_dev_l1', 'ta_club_l2', 'ta_perf_l3'] } }, { level: 'mandatory', rule: 'first_aid' }, { level: 'desired', rule: 'sia_safeguarding' }] },
      { name: 'Trainee Coach', department: 'Coaching', notes: 'Coaching under supervision.',
        requirements: [{ level: 'mandatory', rule: { family: 'wwcc_paid' } }, { level: 'mandatory', rule: 'ta_trainee' }, { level: 'desired', rule: 'first_aid' }] },
      { name: 'Volunteer', department: 'Volunteers', notes: 'Club days and events.',
        requirements: [{ level: 'mandatory', rule: { family: ['wwcc_volunteer', 'wwcc_paid'] } }] },
    ],
  },
  {
    id: 'gym',
    name: 'Gym or fitness centre',
    description: 'Gyms, fitness centres and strength and conditioning programs.',
    roles: [
      { name: 'Personal Trainer', department: 'Fitness', notes: 'One-on-one and small group training.',
        requirements: [{ level: 'mandatory', rule: 'cert4_fitness' }, { level: 'mandatory', rule: 'first_aid' }, { level: 'mandatory', rule: 'cpr' }, { level: 'desired', rule: { family: 'wwcc_paid' } }] },
      { name: 'Group Fitness Instructor', department: 'Fitness', notes: 'Runs classes.',
        requirements: [{ level: 'mandatory', rule: { any_of: ['cert3_fitness', 'cert4_fitness'] } }, { level: 'mandatory', rule: 'cpr' }, { level: 'desired', rule: 'first_aid' }] },
      { name: 'Strength and Conditioning Coach', department: 'Fitness', notes: 'Works with athletes and teams.',
        requirements: [{ level: 'mandatory', rule: { any_of: ['asca_l1', 'asca_l2_assoc', 'asca_l2_prof', 'asca_l3_elite', 'asca_l3_master'] } }, { level: 'mandatory', rule: 'first_aid' }, { level: 'mandatory', rule: { family: 'wwcc_paid' } }] },
      { name: 'Front Desk', department: 'Administration', notes: 'Reception and memberships.',
        requirements: [{ level: 'desired', rule: 'first_aid' }, { level: 'desired', rule: 'cpr' }] },
    ],
  },
  {
    id: 'holiday_program',
    name: 'School holiday program',
    description: 'Holiday and vacation care programs with sport and activities.',
    roles: [
      { name: 'Program Coordinator', department: 'Programs', notes: 'Runs the day and supervises leaders.',
        requirements: [{ level: 'mandatory', rule: { family: 'wwcc_paid' } }, { level: 'mandatory', rule: 'first_aid' }, { level: 'mandatory', rule: 'cpr' }, { level: 'desired', rule: 'sia_safeguarding' }] },
      { name: 'Activity Leader', department: 'Programs', notes: 'Leads games and activities.',
        requirements: [{ level: 'mandatory', rule: { family: 'wwcc_paid' } }, { level: 'mandatory', rule: 'cpr' }, { level: 'desired', rule: 'first_aid' }, { level: 'desired', rule: 'asc_ces' }] },
      { name: 'Pool Supervisor', department: 'Aquatics', notes: 'Supervises swimming sessions.',
        requirements: [{ level: 'mandatory', rule: { family: 'wwcc_paid' } }, { level: 'mandatory', rule: 'pool_lifeguard' }, { level: 'mandatory', rule: 'first_aid' }] },
      { name: 'Volunteer Helper', department: 'Volunteers', notes: 'Helps leaders on the day.',
        requirements: [{ level: 'mandatory', rule: { family: ['wwcc_volunteer', 'wwcc_paid'] } }] },
    ],
  },
];
