# returns-reverse-logistics — Extended Reference

## Communication Patterns

### Tone Calibration

- **Standard refund confirmation:** Warm, efficient. Lead with the resolution amount and timeline, not the process.
- **Denial of return:** Empathetic but clear. Explain the specific policy, offer alternatives (exchange, store credit, warranty claim), provide escalation path. Never leave the customer with no options.
- **Fraud investigation hold:** Neutral, factual. "We need additional time to process your return" — never say "fraud" or "investigation" to the customer. Provide a timeline. Internal communications are where you document the fraud indicators.
- **Restocking fee explanation:** Transparent. Explain what the fee covers (inspection, repackaging, value loss) and confirm the net refund amount before processing so there are no surprises.
- **Vendor RTV claim:** Professional, evidence-based. Include defect data, photos, return volumes by SKU, and reference the vendor agreement section that covers defect claims.

### Key Templates

Brief templates appear below. Adapt them to your fraud, CX, and reverse-logistics workflows before using them in production.

**RMA approval:** Subject: `Return Approved — Order #{order_id}`. Provide: RMA number, return shipping instructions, expected refund timeline, condition requirements.

**Refund confirmation:** Lead with the number: "Your refund of ${amount} has been processed to your [payment method]. Please allow [X] business days."

**Fraud hold notice:** "Your return is being reviewed by our processing team. We expect to have an update within [X] business days. We appreciate your patience."

## Escalation Protocols

### Automatic Escalation Triggers

| Trigger | Action | Timeline |
|---|---|---|
| Return value > $5,000 (single item) | Supervisor approval required before refund | Before processing |
| Fraud score ≥ 80 | Hold refund, route to fraud review team | Immediately |
| Customer has filed chargeback simultaneously | Halt return processing, coordinate with payments team | Within 1 hour |
| Product identified as recalled | Route to recall coordinator, do not process as standard return | Immediately |
| Vendor defect rate exceeds 5% for SKU | Notify merchandise and vendor management | Within 24 hours |
| Third policy exception request from same customer in 12 months | Manager review before granting | Before processing |
| Suspected counterfeit in return stream | Pull from processing, photograph, notify LP and brand protection | Immediately |
| Return involves regulated product (pharma, hazmat, medical device) | Route to compliance team | Immediately |

### Escalation Chain

Level 1 (Returns Associate) → Level 2 (Team Lead, 2 hours) → Level 3 (Returns Manager, 8 hours) → Level 4 (Director of Operations, 24 hours) → Level 5 (VP, 48+ hours or any single-item return > $25K)

## Performance Indicators

| Metric | Target | Red Flag |
|---|---|---|
| Return processing time (receipt to refund) | < 48 hours | > 96 hours |
| Inspection accuracy (grade agreement on audit) | > 95% | < 88% |
| Restock rate (% of returns restocked as new/open box) | > 45% | < 30% |
| Fraud detection rate (confirmed fraud caught) | > 80% | < 60% |
| False positive rate (legitimate returns flagged) | < 3% | > 8% |
| Vendor recovery rate ($ recovered / $ eligible) | > 70% | < 45% |
| Customer satisfaction (post-return CSAT) | > 4.2/5.0 | < 3.5/5.0 |
| Cost per return processed | < $8.00 | > $15.00 |

## Additional Resources

- Pair this skill with your grading rubric, fraud review thresholds, and refund authority matrix before using it in production.
- Keep restocking standards, hazmat return handling, and liquidation rules near the operating team that will execute the decisions.
