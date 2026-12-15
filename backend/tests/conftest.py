import pytest

from app.api import routes
from app.core.database import Database
from app.services.job_manager import JobManager


@pytest.fixture(autouse=True, scope="session")
def _isolate_test_database(tmp_path_factory):
    """Ensure pytest uses a temporary SQLite DB so real user history is never polluted."""
    temp_dir = tmp_path_factory.mktemp("vd_test")
    test_db = Database(temp_dir / "test_history.db")
    routes.db = test_db
    routes.job_manager = JobManager(
        download_dir=temp_dir / "downloads",
        db=test_db,
        cookies_file_path=temp_dir / "cookies.txt",
    )
