import json
Y=lambda n:{"type":"years_from_issue","years":n}
NONE={"type":"none"}
def Q(id,name,cat,expiry,evidence,code=None,providers=None,note=None,needs_membership=None,parent=None,docs=1):
    d={"id":id,"name":name,"category":cat,"expiry":expiry,"evidence":evidence,"evidence_documents":docs}
    if code:d["unit_code"]=code
    if providers:d["approved_providers"]=providers
    if note:d["note"]=note
    if needs_membership:d["needs_membership"]=needs_membership
    if parent:d["expiry"]={"type":"while_parent_current","parent":parent}
    return d
cert="Copy of certificate showing name, date of completion and training provider."
acc="Copy of accreditation showing name and date of completion."
asca="Copy of ASCA accreditation showing name, accreditation level and date of last renewal."
sia="Copy of completion certificate showing name and date of completion."
ta="Copy of qualification showing name and date of completion, plus evidence of current Tennis Australia membership."
aa="Evidence of accreditation confirming name and accreditation level/status."
ac="Evidence of AusCycling accreditation confirming name and successful completion of the course."
quals=[
 Q("wwcc_paid","Working with Children Check (Paid) – QLD Blue Card","Child safety",Y(5),"Photo of a valid Paid Blue Card or evidence of a valid exemption. An approval email is accepted temporarily until the card arrives.",note="Allows a provisional status while the card is pending."),
 Q("wwcc_volunteer","Working with Children Check (Volunteer) – QLD Blue Card","Child safety",Y(5),"Photo of a valid Volunteer Blue Card or evidence of a valid exemption. An approval email is accepted temporarily until the card arrives.",note="Allows a provisional status while the card is pending."),
 Q("cpr","CPR Certificate","First aid & safety",Y(1),cert,code="HLTAID009"),
 Q("first_aid","First Aid Certificate","First aid & safety",Y(3),cert,code="HLTAID011"),
 Q("pool_lifeguard","Pool Lifeguard Qualification","Aquatics",{"type":"annual_update"},"Initial qualification certificate (name, date, provider) plus certificate of the most recent annual update.",code="SISSS00133",docs=2),
 Q("water_rescues","Perform Water Rescues","Aquatics",Y(1),"Copy of initial qualification certificate showing name, date of completion and training provider.",code="SISCAQU020"),
 Q("pool_plant","Pool Plant Operators Course","Aquatics",NONE,cert),
 Q("swim_teacher","Swim Teacher Licence","Learn to swim",Y(3),"Copy of swimming licence showing the swim teacher qualification and obtainment date.",code="SISSS00132",providers=["AUSTSWIM – Teacher of Swimming & Water Safety (TSW)","Royal Life Saving – Swim Teacher Course","Swim Australia – Swim Australia Teacher (SAT)","AMPD – Swimming and Water Safety Teacher"],note="Does not allow teaching babies & toddlers without the endorsement."),
 Q("end_comp_strokes","Swim Teacher – Competitive Strokes Endorsement","Learn to swim",None,"Copy of swimming licence showing the Competitive Strokes endorsement.",code="SISSSWM001 / SISSSCO005 / SISCAQU020",providers=["AUSTSWIM – Towards Competitive Strokes and Coaching (TCS)","Swim Australia – Swim Squad Fundamentals (SSF)","AMPD – Competitive Stroke Fundamentals"],parent="swim_teacher"),
 Q("end_access_incl","Swim Teacher – Access & Inclusion Endorsement","Learn to swim",None,"Copy of swimming licence showing the Access & Inclusion endorsement.",code="SISCAQU028",providers=["AUSTSWIM – Teacher of Aquatics – Access & Inclusion (TAI)","Royal Life Saving – Swim Teacher Extension: People with a Disability","Swim Australia – Teacher of Learners with Disability (LWD)"],parent="swim_teacher"),
 Q("end_adults","Swim Teacher – Adults Endorsement","Learn to swim",None,"Copy of swimming licence showing the Adults endorsement.",providers=["AUSTSWIM – Teacher of Adults (AD)"],parent="swim_teacher",note="Provider should match the swim teacher licence provider."),
 Q("end_babies","Swim Teacher – Babies & Toddlers Endorsement","Learn to swim",None,"Copy of swimming licence showing the Babies & Toddlers endorsement.",code="SISCAQU027",providers=["AUSTSWIM – Teacher of Infant & Preschool Aquatics (INF)","Royal Life Saving – Swim Teacher Extension: Infant & Toddler","Swim Australia – Teacher of Babies & Toddlers (B&T)","AMPD – Babies & Toddlers"],parent="swim_teacher",note="Provider should match the swim teacher licence provider."),
 Q("swim_coach_licence","Australian Swim Coach Licence","Swim coaching",Y(1),"Evidence of current Australian Swim Coach Licence."),
 Q("swim_coach_adv","Australian Swim Coach Advanced Endorsement","Swim coaching",NONE,"Evidence of current coaching qualification showing the Advanced Endorsement."),
 Q("swim_coach_perf","Australian Swim Coach Performance Endorsement","Swim coaching",NONE,"Evidence of current coaching qualification showing the Performance Endorsement."),
 Q("asc_ces","ASC Community Coaching Essential Skills Course","General coaching",NONE,"Evidence of completion confirming name and course completion."),
 Q("sia_annual","SIA Annual Update","Sport integrity",{"type":"calendar_annual","expires_on":"01-01","grace_until":"01-30"},sia,note="New course released each December; must be completed by 30 January."),
 Q("sia_antidoping","SIA Anti-Doping Fundamentals","Sport integrity",NONE,sia),
 Q("sia_comp_manip","SIA Competition Manipulation and Sport Betting","Sport integrity",NONE,sia),
 Q("sia_coaches","SIA Coaches Course","Sport integrity",NONE,sia),
 Q("sia_safeguarding","SIA Safeguarding Children & Young People in Sport","Sport integrity",NONE,sia),
 Q("sia_whereabouts","SIA Australia Whereabouts","Sport integrity",NONE,sia),
 Q("tri_l1","Aus Triathlon (Level 1) Foundation Coach","Multisport",Y(1),acc),
 Q("tri_l2","Aus Triathlon (Level 2) Development Coach","Multisport",Y(1),acc),
 Q("tri_l3","Aus Triathlon (Level 3) Performance Coach","Multisport",Y(1),acc),
 Q("tri_l4","Aus Triathlon (Level 4) High-Performance Coach","Multisport",Y(1),acc),
 Q("auscyc_coach_l1","AusCycling (Coach Level 1) Development Coach","Multisport",Y(4),ac+" Include discipline."),
 Q("auscyc_coach_l2","AusCycling (Coach Level 2) Advanced Coach","Multisport",Y(4),ac),
 Q("auscyc_inst_l0","AusCycling (Instructor Level 0) AusBike Instructor","Multisport",NONE,ac+" Also evidence of AusCycling membership.",needs_membership="AusCycling"),
 Q("auscyc_inst_l1","AusCycling (Instructor Level 1) Community Instructor","Multisport",Y(4),ac),
 Q("auscyc_inst_l2","AusCycling (Instructor Level 2) Foundation Instructor","Multisport",Y(4),ac+" Include discipline."),
 Q("auscyc_inst_l3","AusCycling (Instructor Level 3) Development Instructor","Multisport",Y(4),ac+" Include discipline."),
 Q("auscyc_inst_l4_mtb","AusCycling (Instructor Level 4) Advanced Instructor MTB","Multisport",Y(4),ac),
 Q("auscyc_road_leader","AusCycling Road Ride Leader","Multisport",Y(4),ac),
 Q("aa_youth_l1","Australian Athletics (Level 1) Youth Coach","Multisport",Y(1),aa),
 Q("aa_dev_l2","Australian Athletics (Level 2) Development Coach","Multisport",Y(1),aa),
 Q("aa_perf_l3","Australian Athletics (Level 3) Performance Coach","Multisport",Y(1),aa),
 Q("aa_hp_l4","Australian Athletics (Level 4) High-Performance Coach","Multisport",Y(1),aa),
 Q("aa_rrc_l1","Australian Athletics Recreational Running Coach (Level 1)","Multisport",Y(1),aa),
 Q("aa_rrc_l2","Australian Athletics Recreational Running Coach (Level 2)","Multisport",Y(1),aa),
 Q("cert3_fitness","Certificate III in Fitness","Fitness",NONE,"Copy of qualification showing name, qualification and training provider.",code="SIS30321"),
 Q("cert4_fitness","Certificate IV in Fitness","Fitness",NONE,"Copy of qualification showing name, qualification and training provider.",code="SIS40221"),
 Q("asca_intro","ASCA Intro Accreditation","Fitness",Y(1),asca),
 Q("asca_l1","ASCA Level 1 Accreditation","Fitness",Y(1),asca),
 Q("asca_l2_assoc","ASCA Level 2 Associate Accreditation","Fitness",Y(1),asca),
 Q("asca_l2_prof","ASCA Level 2 Professional Accreditation","Fitness",Y(1),asca),
 Q("asca_l3_elite","ASCA Level 3 Elite Accreditation","Fitness",Y(1),asca),
 Q("asca_l3_master","ASCA Level 3 Master Accreditation","Fitness",Y(1),asca),
 Q("ta_trainee","Tennis Australia Trainee Coach","Tennis",{"type":"membership_annual"},ta,needs_membership="Tennis Australia"),
 Q("ta_dev_l1","Tennis Australia Development Coach (Level 1)","Tennis",{"type":"membership_annual"},ta,needs_membership="Tennis Australia"),
 Q("ta_club_l2","Tennis Australia Club Professional Coach (Level 2)","Tennis",{"type":"membership_annual"},ta,needs_membership="Tennis Australia"),
 Q("ta_perf_l3","Tennis Australia Performance Coach (Level 3)","Tennis",{"type":"membership_annual"},ta,needs_membership="Tennis Australia"),
 Q("marine_licence","Marine Licence (QLD TMR)","Rowing",NONE,"Copy of licence showing name and date of birth."),
 Q("ra_l1","Rowing Australia Coach Level 1","Rowing",Y(4),acc),
 Q("ra_l2","Rowing Australia Coach Level 2","Rowing",Y(4),acc),
 Q("ra_l3","Rowing Australia Coach Level 3","Rowing",Y(4),acc),
 Q("ra_l4","Rowing Australia Coach Level 4","Rowing",Y(4),acc),
 Q("ra_riggers","Rowing Australia Riggers Coach","Rowing",Y(4),acc),
 Q("gcc_annual_update","GCC Annual Compliance Update","Organisation-specific",{"type":"org_managed_annual"},"Completion recorded in ERM, or evidence of completion of the assigned update.",note="Required once employed, not before starting. Org-specific: belongs to GCC/GSA, not the shared catalogue."),
 Q("gcc_volunteers","GCC Volunteers Course","Organisation-specific",NONE,"Copy of completion statement.",note="Org-specific."),
 Q("coffee","Prepare & Serve Coffee","Other",NONE,cert),
]
ids={q["id"] for q in quals}
GCC={"qual":"gcc_annual_update","when":"once_employed"}
SIA_BASE=["sia_annual","sia_antidoping","sia_safeguarding"]
SIA_HEAD=["sia_annual","sia_antidoping","sia_comp_manip","sia_coaches","sia_safeguarding"]
END={"any_of":["end_comp_strokes","end_access_incl","end_adults","end_babies"]}
def P(dept,name,mand,des=(),notes=None):
    d={"department":dept,"name":name,"mandatory":list(mand),"desired":list(des)}
    if notes:d["notes"]=notes
    return d
pos=[
 P("Learn to Swim","Swim School Co-ordinator",["wwcc_paid","cpr","first_aid",GCC],["coffee"]),
 P("Learn to Swim","Pool Deck & School Swimming Supervisor",["wwcc_paid","cpr","first_aid","swim_teacher","pool_lifeguard",GCC]),
 P("Learn to Swim","LTS Instructor",["wwcc_paid","cpr","swim_teacher",GCC],["first_aid","pool_lifeguard"]),
 P("Learn to Swim","LTS Instructor (+Endorsement)",["wwcc_paid","cpr","first_aid","swim_teacher",END,GCC],["pool_lifeguard"]),
 P("Learn to Swim","Swim School Admin Assistant",["wwcc_paid",GCC],["cpr"]),
 P("Learn to Swim","General Services Assistant",["wwcc_paid",GCC],["cpr","first_aid"]),
 P("Learn to Swim","Kiosk Assistant",["wwcc_paid",GCC],["cpr","coffee"]),
 P("Learn to Swim","Lifeguard",["wwcc_paid","cpr","first_aid","pool_lifeguard",GCC],notes=["Policy says 'Lifeguard Qualification'; mapped to Pool Lifeguard Qualification – confirm."]),
 P("Swim Squads","Head Swim Coach",["wwcc_paid","cpr","first_aid","swim_coach_licence","swim_coach_adv","pool_plant","pool_lifeguard"]+SIA_HEAD+["sia_whereabouts",GCC],["swim_coach_perf"]),
 P("Swim Squads","Swim Coach & Aquatic Services",["wwcc_paid","cpr","first_aid","swim_coach_licence","pool_plant","pool_lifeguard"]+SIA_BASE+[GCC]),
 P("Swim Squads","Swim Coach",["wwcc_paid","cpr","first_aid","swim_coach_licence","pool_lifeguard"]+SIA_BASE+[GCC]),
 P("Swim Squads","Assistant Swim Coach",["wwcc_paid","cpr","first_aid","swim_coach_licence","asc_ces"]+SIA_BASE+[GCC],["pool_lifeguard","pool_plant"]),
 P("Swim Squads","Aquatics Services Assistant",["wwcc_paid","pool_plant","pool_lifeguard",GCC],["cpr"]),
 P("Multisport","Head Coach Multisport",["wwcc_paid","cpr","first_aid","tri_l2","pool_lifeguard"]+SIA_HEAD+[GCC],["tri_l3","auscyc_inst_l1","aa_rrc_l1"]),
 P("Multisport","Multisport Coach",["wwcc_paid","cpr","first_aid","tri_l1","pool_lifeguard"]+SIA_BASE+[GCC],["swim_teacher","auscyc_inst_l1","aa_rrc_l1"],notes=["Policy lists desired 'LTS Instructor' (a position); mapped to Swim Teacher Licence – confirm."]),
 P("Multisport","Assistant Multisport Coach",["wwcc_paid","cpr","first_aid","tri_l1","asc_ces"]+SIA_BASE+[GCC],["swim_teacher","pool_lifeguard"],notes=["Desired 'LTS Instructor' mapped to Swim Teacher Licence – confirm."]),
 P("Fitness","Athlete Development & Fitness Manager",["wwcc_paid","cpr","first_aid","cert4_fitness",{"any_of":["asca_l2_assoc","asca_l2_prof"]},"pool_lifeguard"]+SIA_HEAD+[GCC]),
 P("Fitness","Fitness Coach",["wwcc_paid","cpr","first_aid","cert4_fitness","asca_l1"]+SIA_BASE+[GCC],["pool_lifeguard"]),
 P("Fitness","Assistant Fitness Coach",["wwcc_paid","cpr","first_aid","cert3_fitness","asca_intro","asc_ces"]+SIA_BASE+[GCC],["pool_lifeguard"]),
 P("Fitness","Junior Camp Assistant",["wwcc_paid",GCC],["cpr","first_aid","pool_lifeguard"]),
 P("Tennis","Head Tennis Coach",["wwcc_paid","cpr","first_aid",{"any_of":["ta_club_l2","ta_perf_l3"]}]+SIA_HEAD+[GCC],["pool_lifeguard"]),
 P("Tennis","Senior Tennis Coach",["wwcc_paid","cpr","first_aid",{"any_of":["ta_club_l2","ta_perf_l3"]}]+SIA_BASE+[GCC]),
 P("Tennis","Tennis Coach",["wwcc_paid","cpr","first_aid","ta_dev_l1"]+SIA_BASE+[GCC]),
 P("Tennis","Junior Tennis Assistant",["wwcc_paid","ta_trainee","asc_ces",GCC],["cpr"]),
 P("Rowing","GSA Rowing Coordinator",["wwcc_paid","cpr","first_aid","water_rescues","marine_licence",GCC],["ra_l1"]),
 P("Rowing","GSA Rowing Coach",["wwcc_paid","cpr","first_aid","water_rescues","marine_licence","ra_l1","asc_ces"]+SIA_BASE+[GCC],["ra_l2","ra_riggers"]),
 P("Operations","Director of GSA",["wwcc_paid","cpr","first_aid","pool_lifeguard",{"free_text":"Relevant sports coaching experience and a corresponding coaching qualification"},{"free_text":"A relevant tertiary qualification"}]+SIA_HEAD+["sia_whereabouts",GCC],["pool_plant"]),
 P("Operations","GSA Admin Officer",["wwcc_paid","cpr",GCC],["first_aid"]),
 P("Operations","GSA Sport Administrator",["wwcc_paid","cpr",GCC],["first_aid"]),
 P("Operations","GSA Marketing Coordinator",["wwcc_paid",GCC]),
 P("Operations","GSA Volunteer",["wwcc_volunteer","gcc_volunteers","asc_ces"],notes=["Volunteers doing coaching must also hold the coaching qualification required for the equivalent paid role."]),
 P("External","External Aquatic Facilities Lead",["wwcc_paid","cpr","first_aid","swim_teacher",GCC]),
 P("External","Kallangur LTS Instructor",["wwcc_paid","cpr","swim_teacher",GCC],["first_aid","pool_lifeguard"]),
 P("External","Kallangur LTS Instructor (+Endorsement)",["wwcc_paid","cpr","first_aid","swim_teacher",END,GCC],["pool_lifeguard"],notes=["Part 1 calls this 'LTS Instructor (+Endorsement)'; named as in Part 2 to avoid a duplicate."]),
]
# validate references
def refs(r):
    if isinstance(r,str):return [r]
    if "qual" in r:return [r["qual"]]
    if "any_of" in r:return r["any_of"]
    return []
for p in pos:
    for r in p["mandatory"]+p["desired"]:
        for x in refs(r): assert x in ids,(p["name"],x)
used={x for p in pos for r in p["mandatory"]+p["desired"] for x in refs(r)}
out={"source":"GSA Staff Position Qualifications & Classification Policy – DRAFT 3 (6 Nov 2026), Part 1","organisation":"Genesis Sport & Aquatics (GSA)",
 "expiry_types":{"years_from_issue":"Expires N years after the issue date","annual_update":"Initial certificate plus an annual update; expires 1 year after the latest update","calendar_annual":"Expires on a fixed date each year, with a grace period","membership_annual":"Qualification doesn't expire but needs a current membership; expiry = membership end date","while_parent_current":"Valid while the parent qualification is current","org_managed_annual":"Organisation sets and tracks the annual requirement","none":"Does not expire"},
 "requirement_forms":{"\"qual_id\"":"must hold","{\"any_of\": [...]}":"must hold at least one","{\"qual\": id, \"when\": \"once_employed\"}":"not needed before starting; due after commencement","{\"free_text\": ...}":"shown to the admin, checked manually"},
 "qualifications":quals,"positions":pos}
json.dump(out,open("gsa_requirements_seed.json","w"),indent=2,ensure_ascii=False)
print(len(quals),"qualifications;",len(pos),"positions;",len(ids-used),"in catalogue but not required by any position")
