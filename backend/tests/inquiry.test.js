// Must be first: app.js does not load .env, only server.js does
import 'dotenv/config';
import request from 'supertest';
import app from '../src/app.js';
import pool from '../src/db.js';

const runId = Date.now();
let count = 0;
const createdIds = [];

let alice;
let bob;

// An agent keeps the login cookie, like a browser
async function loginAs(email) {
  const agent = request.agent(app);
  const res = await agent
    .post('/api/auth/login')
    .send({ email, password: 'Password123!' });
  expect(res.status).toBe(200);
  return agent;
}

async function createTestInquiry(agent) {
  count += 1;
  const res = await agent.post('/api/inquiries').send({
    customer_name: 'Test Customer',
    email: 'test.customer@example.com',
    subject: `Test ${runId}-${count}`,
    description: 'Created by an automated test',
  });
  expect(res.status).toBe(201);
  createdIds.push(res.body.inquiry.id);
  return res.body.inquiry;
}

beforeAll(async () => {
  alice = await loginAs('alice@example.com');
  bob = await loginAs('bob@example.com');
});

// Delete only the inquiries this test run made
afterAll(async () => {
  if (createdIds.length > 0) {
    await pool.query('DELETE FROM inquiries WHERE id = ANY($1)', [createdIds]);
  }
  await pool.end();
});

describe('Access rule', () => {
  test("staff can't open another staff member's inquiry → 404", async () => {
    const inquiry = await createTestInquiry(alice);

    const res = await bob.get(`/api/inquiries/${inquiry.id}`);

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Inquiry not found');
  });

  test("staff can't change another staff member's inquiry → 404", async () => {
    const inquiry = await createTestInquiry(alice);

    const res = await bob
      .patch(`/api/inquiries/${inquiry.id}/status`)
      .send({ status: 'in_progress', version: 1 });

    expect(res.status).toBe(404);
  });
});

describe('Status rules', () => {
  test('New → In Progress works and version goes up', async () => {
    const inquiry = await createTestInquiry(alice);

    const res = await alice
      .patch(`/api/inquiries/${inquiry.id}/status`)
      .send({ status: 'in_progress', version: 1 });

    expect(res.status).toBe(200);
    expect(res.body.inquiry.status).toBe('in_progress');
    expect(res.body.inquiry.version).toBe(2);
  });

  test('New → Resolved is blocked → 422', async () => {
    const inquiry = await createTestInquiry(alice);

    const res = await alice
      .patch(`/api/inquiries/${inquiry.id}/status`)
      .send({ status: 'resolved', version: 1 });

    expect(res.status).toBe(422);
    expect(res.body.error).toBe('Cannot change status from new to resolved');
  });

  test('old version (two tabs) → 409', async () => {
    const inquiry = await createTestInquiry(alice);

    // Tab 1 saves first
    await alice
      .patch(`/api/inquiries/${inquiry.id}/status`)
      .send({ status: 'in_progress', version: 1 })
      .expect(200);

    // Tab 2 still has version 1
    const res = await alice
      .patch(`/api/inquiries/${inquiry.id}/status`)
      .send({ status: 'in_progress', version: 1 });

    expect(res.status).toBe(409);
  });
});

describe('History', () => {
  test('every action is saved with who did it, and a reopen is marked', async () => {
    const inquiry = await createTestInquiry(alice);
    const url = `/api/inquiries/${inquiry.id}/status`;

    await alice.patch(url).send({ status: 'in_progress', version: 1 }).expect(200);
    await alice.patch(url).send({ status: 'resolved', version: 2 }).expect(200);
    await alice.patch(url).send({ status: 'in_progress', version: 3 }).expect(200); // reopen

    const res = await alice.get(`/api/inquiries/${inquiry.id}`);
    const { history } = res.body.inquiry;

    // Newest first; from_status null = created
    expect(history.map((h) => [h.from_status, h.to_status])).toEqual([
      ['resolved', 'in_progress'],
      ['in_progress', 'resolved'],
      ['new', 'in_progress'],
      [null, 'new'],
    ]);
    expect(history[0].changed_by_name).toBe('Alice Staff');
    expect(res.body.inquiry.was_reopened).toBe(true);
  });

  test('a rejected change (old version) saves no history', async () => {
    const inquiry = await createTestInquiry(alice);
    const url = `/api/inquiries/${inquiry.id}/status`;

    await alice.patch(url).send({ status: 'in_progress', version: 1 }).expect(200);
    await alice.patch(url).send({ status: 'in_progress', version: 1 }).expect(409);

    const res = await alice.get(`/api/inquiries/${inquiry.id}`);
    expect(res.body.inquiry.history).toHaveLength(2);
    expect(res.body.inquiry.was_reopened).toBe(false);
  });
});

describe('Validation', () => {
  test('no email and no phone → 400 with a contact error', async () => {
    const res = await alice.post('/api/inquiries').send({
      customer_name: 'Test Customer',
      subject: `Test ${runId}-no-contact`,
      description: 'Created by an automated test',
    });

    expect(res.status).toBe(400);
    expect(res.body.fields.contact).toBe('Give an email or a phone number');
  });
});
describe('Phone validation', () => {
  test('phone with letters → 400 with a phone error', async () => {
    const res = await alice.post('/api/inquiries').send({
      customer_name: 'Test Customer',
      phone: 'abc',
      subject: `Test ${runId}-bad-phone`,
      description: 'Created by an automated test',
    });

    expect(res.status).toBe(400);
    expect(res.body.fields.phone).toBe('Phone must be 10 digits starting with 0, like 0771234567');
  });

  test('a number that is not 10 digits (here +94…) → 400', async () => {
    const res = await alice.post('/api/inquiries').send({
      customer_name: 'Test Customer',
      phone: '+94771234567',
      subject: `Test ${runId}-long-phone`,
      description: 'Created by an automated test',
    });

    expect(res.status).toBe(400);
    expect(res.body.fields.phone).toBe('Phone must be 10 digits starting with 0, like 0771234567');
  });

  test('spaces and dashes are removed, so the same number is found as a duplicate', async () => {
    const subject = `Test ${runId}-phone-duplicate`;
    const first = await alice.post('/api/inquiries').send({
      customer_name: 'Test Customer',
      phone: '077 123-4567',
      subject,
      description: 'Created by an automated test',
    });
    expect(first.status).toBe(201);
    createdIds.push(first.body.inquiry.id);
    expect(first.body.inquiry.phone).toBe('0771234567');

    const second = await alice.post('/api/inquiries').send({
      customer_name: 'Test Customer',
      phone: '0771234567',
      subject,
      description: 'Created by an automated test',
    });
    expect(second.status).toBe(409);
  });
});

describe('Edit details', () => {
  // A new subject each time, so the duplicate rule does not block another test
  let editCount = 0;
  function newDetails() {
    editCount += 1;
    return {
      customer_name: 'Fixed Name',
      email: 'fixed@example.com',
      phone: '',
      subject: `Test ${runId}-edited-${editCount}`,
      description: 'Fixed description',
    };
  }

  test('owner can fix the details; version goes up and history saves "edited"', async () => {
    const inquiry = await createTestInquiry(alice);

    const res = await alice
      .patch(`/api/inquiries/${inquiry.id}`)
      .send({ ...newDetails(), version: 1 });

    expect(res.status).toBe(200);
    expect(res.body.inquiry.customer_name).toBe('Fixed Name');
    expect(res.body.inquiry.phone).toBe(null);
    expect(res.body.inquiry.status).toBe('new');
    expect(res.body.inquiry.version).toBe(2);
    expect(res.body.inquiry.history[0].action).toBe('edited');
    expect(res.body.inquiry.history[0].changed_by_name).toBe('Alice Staff');
  });

  test('old version (two tabs) → 409', async () => {
    const inquiry = await createTestInquiry(alice);
    const url = `/api/inquiries/${inquiry.id}`;

    const details = newDetails();

    await alice.patch(url).send({ ...details, version: 1 }).expect(200);
    const res = await alice.patch(url).send({ ...details, version: 1 });

    expect(res.status).toBe(409);
  });

  test("staff can't edit another staff member's inquiry → 404", async () => {
    const inquiry = await createTestInquiry(alice);

    const res = await bob
      .patch(`/api/inquiries/${inquiry.id}`)
      .send({ ...newDetails(), version: 1 });

    expect(res.status).toBe(404);
  });

  test('removing both email and phone → 400 with a contact error', async () => {
    const inquiry = await createTestInquiry(alice);

    const res = await alice
      .patch(`/api/inquiries/${inquiry.id}`)
      .send({ ...newDetails(), email: '', phone: '', version: 1 });

    expect(res.status).toBe(400);
    expect(res.body.fields.contact).toBe('Give an email or a phone number');
  });
});