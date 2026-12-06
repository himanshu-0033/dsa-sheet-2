import os
import uuid
import unittest
from unittest.mock import patch
import app as service


@unittest.skipUnless(os.getenv("DSA_TEST_MONGODB_URI"), "Set DSA_TEST_MONGODB_URI to test against MongoDB")
class Accounts(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.env = patch.dict(os.environ, MONGODB_URI=os.environ["DSA_TEST_MONGODB_URI"],
                             MONGODB_DB="dsa_test_"+uuid.uuid4().hex, GOOGLE_CLIENT_ID="test-client")
        cls.env.start()
        service.database.cache_clear()

    @classmethod
    def tearDownClass(cls):
        db = service.database()
        db.client.drop_database(db.name)
        db.client.close()
        service.database.cache_clear()
        cls.env.stop()

    def setUp(self):
        self.browser = service.app.test_client()
        self.login = "test-"+uuid.uuid4().hex
        self.password = "long test password"
        self.owner = None
        self.question = next(iter(service.IDS.values()))

    def post(self, action, client=None, **data):
        return (client or self.browser).post("/api/index", json={"action":action, "account":self.owner, **data},
                                              headers={"X-DSA-Request":"1"})

    def register(self):
        r = self.post("register", login=self.login, password=self.password)
        self.assertEqual(r.status_code, 200, r.json)
        self.owner = r.json["user"]["id"]

    def test_password_accounts_persist_and_isolate(self):
        self.register()
        self.assertNotIn(self.password, str(service.database().users.find_one({"login":self.login})))
        for field, value in [("done",True), ("saved",True), ("revision","revisit"), ("notes","Try a small array")]:
            ident = "Arrays" if field == "notes" else self.question
            self.assertEqual(self.post("change", field=field, id=ident, value=value).status_code, 200)
        other = service.app.test_client()
        r = self.post("register", client=other, login="b-"+self.login, password=self.password)
        self.assertEqual(r.json["progress"], service.empty_progress())
        self.assertEqual(self.post("change", client=other, field="done", id=self.question, value=False).status_code,401)
        self.assertEqual(self.post("logout").status_code,200)
        self.assertIsNone(self.browser.get("/api/index").json["user"])
        self.assertEqual(self.post("login", login=self.login, password="incorrect").status_code,401)
        other_device = service.app.test_client()
        r=self.post("login", client=other_device, login=self.login, password=self.password)
        self.assertEqual(r.json["progress"], {"done":[self.question],"saved":[self.question],
                         "revision":{self.question:"revisit"},"notes":{"Arrays":"Try a small array"}})

    def test_import_is_private_additive_and_repeatable(self):
        self.register()
        self.post("change",field="notes",id="Arrays",value="Keep mine")
        backup={"done":[self.question,"retired"],"saved":[self.question],
                "revision":{self.question:"visited"},"notes":{"Arrays":"Older", "Tries":"Prefix"}}
        first=self.post("import",backup=backup)
        self.assertEqual(first.status_code,200)
        self.assertEqual(first.json["skipped"],1)
        self.assertEqual(first.json,self.post("import",backup=backup).json)
        self.assertEqual(first.json["progress"]["notes"],{"Arrays":"Keep mine","Tries":"Prefix"})
        self.assertEqual(first.json["progress"]["done"],[self.question])
        self.assertEqual(self.post("import",backup={"done":[self.question],"saved":"invalid"}).status_code,400)

    def test_google_link_and_login(self):
        self.register()
        nonce=self.browser.get("/api/index").json["nonce"]
        claims={"sub":uuid.uuid4().hex,"email":"example@gmail.com","email_verified":True,"nonce":nonce}
        with patch.object(service.id_token,"verify_oauth2_token",return_value=claims):
            self.assertEqual(self.post("linkGoogle",credential="test").json["user"]["id"],self.owner)
            self.post("logout")
            claims["nonce"]=self.browser.get("/api/index").json["nonce"]
            self.assertEqual(self.post("google",credential="test").json["user"]["id"],self.owner)

    def test_google_first_then_password(self):
        nonce=self.browser.get("/api/index").json["nonce"]
        claims={"sub":uuid.uuid4().hex,"email":"user@gmail.com","email_verified":True,"nonce":nonce}
        with patch.object(service.id_token,"verify_oauth2_token",return_value=claims):
            user=self.post("google",credential="example").json["user"]
            self.owner=user["id"]
            self.assertFalse(user["hasPassword"])
            result=self.post("addPassword",login=self.login,password=self.password)
            self.assertTrue(result.json["user"]["hasPassword"])
            self.post("logout")
            self.assertEqual(self.post("login",login=self.login,password=self.password).json["user"]["id"],self.owner)

    def test_google_nonce_and_request_origin(self):
        self.browser.get("/api/index")
        with patch.object(service.id_token,"verify_oauth2_token",return_value={"sub":"subject","nonce":"wrong","email_verified":True}):
            self.assertEqual(self.post("google",credential="test").status_code,401)
        self.assertEqual(self.browser.post("/api/index",json={"action":"login"}).status_code,403)
        r=self.browser.post("/api/index",json={"action":"login"},headers={"X-DSA-Request":"1","Origin":"https://elsewhere.example"})
        self.assertEqual(r.status_code,403)
