#!/bin/sh
# Loads the CarpAI four-industry seed data after the standard OFBiz seed load.
# The OFBiz entrypoint sources this file when it is not executable, which is
# the normal case when the hook directory is bind-mounted from Windows.
set -e

/ofbiz/bin/ofbiz --load-data file=component://carpai-erp/data/CarpaiErpSeedData.xml
