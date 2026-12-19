import sys
from pathlib import Path

# the code lives in backend/src (that folder is what gets zipped into Lambda)
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
