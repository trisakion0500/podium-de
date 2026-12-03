DROP PROCEDURE IF EXISTS `SP_LIST_RANKING_SEASON_PAGE`;
DELIMITER $$
CREATE PROCEDURE `SP_LIST_RANKING_SEASON_PAGE` (
    IN i_ranking_id    INT UNSIGNED,         -- 랭킹 ID (1 이상)
    IN i_offset        INT UNSIGNED,         -- 시작 위치 (0부터)
    IN i_size          SMALLINT UNSIGNED     -- 최대 행 수 (1~100)
) COMMENT '관리 API용 랭킹의 시즌 이력 페이징 (모든 상태, 최신 시즌부터)'
BEGIN
    -- ------------------------------------------------------------------------------------------------------------ --
    -- 명칭 : SP_LIST_RANKING_SEASON_PAGE
    -- 작성 : 2026.12.03 trisakion
    -- 내용 : GET /admin/v1/rankings/{id}/seasons (01_DESIGN 10.4). 역할 확인(VIEWER)은 앱이 한다 — 상태를 바꾸지 않는 조회라서다.
    --        RESULT: 0 성공, 1001 파라미터, 1002 랭킹 없음 [codes.SpResult]
    --        성공 데이터: 시즌 행과 total_count. 범위 밖이면 total_count만 채운 1행 — 개발 컨벤션 4.6의 LEFT JOIN ON TRUE
    --        - 랭킹 조회(SP_GET_RANKING_DEFINITION)는 끝나지 않은 시즌만 준다. 끝난 시즌은 여기서 본다.
    --        - forced_by_name은 강제 종료한 계정의 지금 이름이다. 계정은 지우지 않으므로 조인이 비지 않는다.
    --        - PK (ranking_id, season_no) 역순으로 읽는다.
    --        - 잠그지 않는 일반 SELECT라 잠금 순서 대상이 아니다.
    -- ------------------------------------------------------------------------------------------------------------ --
    DECLARE sql_state          CHAR(5)         DEFAULT '00000';
    DECLARE error_no           INT             DEFAULT 0;
    DECLARE error_message      VARCHAR(512)    DEFAULT '';
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        GET DIAGNOSTICS CONDITION 1
            sql_state = RETURNED_SQLSTATE, error_no = MYSQL_ERRNO, error_message = MESSAGE_TEXT;
        SELECT 50001 AS RESULT, sql_state AS SQL_STATE, error_no AS ERROR_NO, error_message AS ERROR_MESSAGE;
    END;

    proc_block: BEGIN
        IF i_ranking_id IS NULL OR i_ranking_id = 0 OR i_offset IS NULL OR i_size IS NULL OR i_size = 0 OR i_size > 100 THEN
            SELECT 1001 AS RESULT;
            LEAVE proc_block;
        END IF;

        IF NOT EXISTS (SELECT 1 FROM ranking_definition WHERE ranking_id = i_ranking_id) THEN
            SELECT 1002 AS RESULT;
            LEAVE proc_block;
        END IF;

        SELECT 0 AS RESULT;
        SELECT p.season_no, p.status, p.start_at, p.end_at, p.review_until, p.review_hold, p.participant_count, p.settled_at,
               p.forced_by, p.forced_by_name, p.forced_reason, cnt.total_count
          FROM (SELECT COUNT(season_no) AS total_count FROM ranking_season WHERE ranking_id = i_ranking_id) cnt
          LEFT JOIN (
                SELECT s.season_no, s.status, s.start_at, s.end_at, s.review_until, s.review_hold, s.participant_count, s.settled_at,
                       s.forced_by, a.display_name AS forced_by_name, s.forced_reason
                  FROM ranking_season s
                  LEFT JOIN admin_account a ON a.admin_account_id = s.forced_by
                 WHERE s.ranking_id = i_ranking_id
                 ORDER BY s.season_no DESC
                 LIMIT i_size OFFSET i_offset
          ) p ON TRUE
         ORDER BY p.season_no DESC;
    END proc_block;
END$$
DELIMITER ;
