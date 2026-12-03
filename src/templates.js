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
          { level: 'mandatory', rule: 'wwcc_paid' },
          { level: 'desired', rule: 'first_aid' },
          { level: 'desired', rule: 'cpr' },
        ],
      },
      {
        name: 'Learn to Swim Instructor', department: 'Learn to Swim',
        notes: 'Teaches lessons in the water.',
        requirements: [
          { level: 'mandatory', rule: 'wwcc_paid' },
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
          { level: 'mandatory', rule: 'wwcc_paid' },
        ],
      },
    ],
  },
];
